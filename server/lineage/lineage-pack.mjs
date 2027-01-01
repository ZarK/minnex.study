// Reads the lineage pack: who held a realm's highest office, and how those people were related.
// Pure functions over the parsed pack (scripts/data/build-lineage-pack.mjs builds it). Years are
// astronomical (1 BCE is 0). Every statement is what Wikidata records, which is uneven: a tenure
// can lack a start or an end, and neither is ever guessed here.

import { appendAll, maxBy, maxNumber, minBy, minNumber, prependAll } from '../array-safe.mjs'
import { createWorldCalendar } from '../atlas/world/world-calendar.mjs'

export const LINEAGE_RESOURCE_ID = 'lineage'
export const LINEAGE_ASSET_ID = 'wikidata-lineage'
export const STUDY_LINEAGE_FORMAT = 'minnex.study-lineage/1'
const QID_RE = /^Q\d+$/u
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/u
const ENTITY_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$/u
const FORBIDDEN_IDS = new Set(['__proto__', 'constructor', 'prototype'])
const HTTPS_URL_RE = /^https:\/\/\S+$/u

// ---- Runtime co-title merging, subordinate guards, and continuous crown tracks ------------------

// Secondary / jure-uxoris / synonym Wikidata office items merged into their primary sovereign
// office at runtime while preserving `heldAs` provenance.
const SAME_OFFICE = new Map([
  ['Q111513255', 'Q18810062'], // King of England (jure uxoris) -> Monarch of England
  ['Q114495999', 'Q18810062'], // Queen of England -> Monarch of England
  ['Q120643751', 'Q9134365'], // King of the United Kingdom -> Monarch of the United Kingdom
  ['Q124086099', 'Q18341329'], // King of Denmark -> Monarch of Denmark
  ['Q115148541', 'Q1268572'], // King of Sweden -> Monarch of Sweden
  ['Q124088226', 'Q1294765'], // King of Norway -> Monarch of Norway
  ['Q58008017', 'Q58802148'], // king of Galicia (jure uxoris) -> Monarch of Galicia
  ['Q58806386', 'Q58005590'], // King of Castile and León (Iure uxoris) -> Monarch of Castile and Leon
  ['Q111728534', 'Q12716207'], // king of Scotland (jure uxoris) -> Monarch of Scotland
  ['Q111728543', 'Q18810066'], // King of Ireland (Iure uxoris) -> King of Ireland
])

/** Maps compact pack sex ('m' | 'f') or explicit 'male' | 'female' to canonical LineageSex, else undefined. */
export function normalizeLineageSex(raw) {
  if (raw === 'm' || raw === 'male') return 'male'
  if (raw === 'f' || raw === 'female') return 'female'
  return undefined
}

// Runtime subordinate office guard so non-sovereign posts (central banks, consorts, governors,
// Olympic committees, military regions, archbishops/bishops, emeritus titles) never outrank
// sovereign head-of-state offices in rulersAt() or listOffices().
const RUNTIME_SUBORDINATE_RE = /\b(?:governor(?:-general)?|consort|queens of|central bank|bank of|olympic com+it+ee|military region|archbishop|bishop|emeritus|grand master of the legion|viceroy|lieutenant|resident general|high commissioner|receiver general|captain general|satrap|deputy|vice|secretary|(?<!prime )minister|mayor|chancellor|rector|chamberlain|councillor|commissioner|prefecture|senator|magistrate|limmu|haseki|elector)\b/iu

function isSubordinateOffice(office) {
  if (!office) return true
  if (typeof office.subordinate === 'boolean') return office.subordinate
  return typeof office.label === 'string' && RUNTIME_SUBORDINATE_RE.test(office.label)
}

// Reviewed historical realms tied to sovereign offices beyond what Wikidata P1906 alone states,
// bridging modern/historical Cliopatria polity QIDs (e.g. Norway's 5 realms, France's Republics &
// Empires, West Germany, Kingdom of Italy, Swedish Empire, Anglo-Saxon England, and Nordic unions).
// Entries may be a realm QID (ranked as `'reviewed'`, head-of-state rank 0) or `{ id, relation }`
// when a union polity already has a primary reviewed office.
const EXTRA_OFFICE_REALMS = new Map([
  ['Q1294765', ['Q2196956', 'Q20', 'Q62623', 'Q62651', 'Q62589']],
  // President of the French Republic: Second (1848–1852), Third (1871–1940), Fourth (1946–1958), Fifth (1958–present)
  ['Q191954', ['Q58326', 'Q70802', 'Q69829', 'Q200686']],
  // Emperor of the French: First French Empire (1804–1815) and Second French Empire (1852–1870)
  ['Q5373953', ['Q71084', 'Q71092']],
  // King of the French: Bourbon Restoration / July Monarchy (1815–1848) & Constitutional Kingdom (1791–1792)
  ['Q3439814', ['Q207162', { id: 'Q70972', relation: 'applies-to-jurisdiction' }]],
  // President of Germany (Federal Republic): West Germany (1949–1990) & Reunited Germany (1990–present)
  ['Q25223', ['Q713750', 'Q183']],
  // Monarch of Italy: Kingdom of Italy (587–1946 in Cliopatria)
  ['Q271148', ['Q172579']],
  // Monarch of England: Anglo-Saxon England (Alfred the Great, Edward the Elder), North Sea Empire & British Empire grouping
  ['Q18810062', ['Q784963', { id: 'Q3281269', relation: 'applies-to-jurisdiction' }, { id: 'Q8680', relation: 'applies-to-jurisdiction' }]],
  ['Q9134365', [{ id: 'Q8680', relation: 'applies-to-jurisdiction' }]],
  // Monarch of Sweden: Swedish Empire (1612–1814) & shared Nordic unions (applies-to-jurisdiction so Norway keeps rank 0)
  ['Q1268572', ['Q34', 'Q215443', { id: 'Q62589', relation: 'applies-to-jurisdiction' }, { id: 'Q62623', relation: 'applies-to-jurisdiction' }]],
  // Monarch of Denmark: Denmark-Norway (1526–1940 in Cliopatria), Kalmar Union & North Sea Empire (1016–1035)
  ['Q18341329', ['Q35', 'Q756617', { id: 'Q62651', relation: 'applies-to-jurisdiction' }, { id: 'Q62623', relation: 'applies-to-jurisdiction' }, { id: 'Q3281269', relation: 'applies-to-jurisdiction' }]],
  // King of Poland: Piast / medieval Kingdom of Poland (1025–1385) alongside Crown of Poland & Commonwealth
  ['Q3273712', ['Q577867']],
  // Monarch of Spain: Spanish Empire union grouping
  ['Q3847454', [{ id: 'Q80702', relation: 'applies-to-jurisdiction' }]],
])

// Reviewed polity facts absent from the base pack's `realms` table (so `personRealms()` era
// scoring and `rulersAt()` map-click lookup resolve Cliopatria polities like French Fifth Republic).
const EXTRA_REALM_FACTS = {
  Q200686: { label: 'French Fifth Republic', names: ['Fifth Republic', 'France'], start: 1958 },
}

function realmRecordOf(pack, realmId) {
  if (!realmId) return null
  return pack.realms?.[realmId] ?? (Object.hasOwn(EXTRA_REALM_FACTS, realmId) ? EXTRA_REALM_FACTS[realmId] : null)
}

// Era-matched realm priority bands for Norway's continuous crown (`Q1294765`) so Explore reign on
// map resolves the exact active polity polygon across all 1,150 years (872 CE – present).
const NORWAY_OFFICE_ID = 'Q1294765'
const NORWAY_REALM_BANDS = [
  { id: 'Q2196956', start: 866, end: 1401 }, // Kingdom of Norway / Norwegian Empire
  { id: 'Q20', start: 866, end: 1401 }, // Old Kingdom of Norway
  { id: 'Q62651', start: 1046, end: 1055 }, // Early personal union Denmark–Norway
  { id: 'Q62623', start: 1397, end: 1525 }, // Kalmar Union
  { id: 'Q62651', start: 1524, end: 1814 }, // Denmark–Norway
  { id: 'Q20', start: 1814, end: 1814 }, // Independent Norway 1814
  { id: 'Q62589', start: 1815, end: 1904 }, // United Kingdoms of Sweden and Norway
  { id: 'Q20', start: 1905, end: Infinity }, // Modern Kingdom of Norway
]

// Curated constitutional crown tracks stitching direct title renames within one continuous crown,
// while keeping distinct constitutional regimes separate with precededBy / continuedBy links.
const CURATED_TRACKS = [
  {
    id: 'Q18384454',
    label: 'Monarchs of France',
    // Offices that resolve directly to this stitched track when queried.
    aliases: ['Q18384454', 'Q3439798'],
    realms: ['Q70972', 'Q69323'],
    members: [
      { officeId: 'Q22923081', minStart: 987 }, // Capetian kings of the Franks (Charlemagne stays Frankish)
      { officeId: 'Q18384454' }, // King of France (1180–1617)
      { officeId: 'Q3439798', maxStart: 1792 }, // King of France and Navarre (1617–1791)
      { officeId: 'Q3439814', maxStart: 1792 }, // King of the French (Louis XVI 1791–1792)
    ],
    precededBy: [{ officeId: 'Q22923081', maxEnd: 987 }],
    continuedBy: [
      { officeId: 'Q5373953' }, // Emperor of the French (First & Second Empires)
      { officeId: 'Q3439814', minStart: 1814 }, // King of the French (Restoration / July Monarchy)
      { officeId: 'Q191954' }, // President of the French Republic
    ],
  },
  {
    id: 'Q18810062',
    label: 'Monarchs of England and the United Kingdom',
    aliases: ['Q18810062', 'Q110324075', 'Q111722535', 'Q9134365'],
    realms: ['Q179876', 'Q161885', 'Q174193', 'Q145'],
    members: [
      { officeId: 'Q18810062' }, // Monarch of England (871–1707, incl. jure uxoris)
      { officeId: 'Q110324075' }, // Monarch of Great Britain (1707–1801)
      { officeId: 'Q111722535' }, // Monarch of the UK of GB and Ireland (1801–1927)
      { officeId: 'Q9134365' }, // Monarch of the United Kingdom (1901–present)
    ],
  },
  {
    id: 'Q2618625',
    label: 'Tsars and Emperors of Russia',
    aliases: ['Q12370489', 'Q2618625'],
    realms: ['Q186096', 'Q34266'],
    members: [
      { officeId: 'Q12370489' }, // Tsar of All Russia (1547–1721)
      { officeId: 'Q2618625' }, // Emperor of all the Russias (1721–1917)
    ],
    precededBy: [{ officeId: 'Q12370487', maxEnd: 1547 }],
    continuedBy: [
      { officeId: 'Q135215773' }, // Soviet Union head of state
      { officeId: 'Q218295' }, // President of Russia
    ],
  },
  {
    id: 'Q3847454',
    label: 'Monarch of Spain',
    aliases: ['Q3847454'],
    realms: ['Q766543', 'Q3399982', 'Q29', 'Q111628725'],
    members: [
      { officeId: 'Q58005590', minStart: 1474 }, // Monarch of Castile and Leon (Catholic Monarchs / Habsburgs)
      { officeId: 'Q58631963', minStart: 1479 }, // Monarch of the Crown of Aragon (Catholic Monarchs / Habsburgs)
      { officeId: 'Q3847454' }, // Monarch of Spain (1700/1714–present)
    ],
    precededBy: [
      { officeId: 'Q58005590', maxEnd: 1474 },
      { officeId: 'Q58631963', maxEnd: 1479 },
    ],
  },
]

// Regime continuity links on standalone offices that precede or continue curated tracks.
const STANDALONE_REGIME_LINKS = new Map([
  ['Q22923081', { continuedBy: [{ officeId: 'Q18384454' }] }],
  ['Q5373953', { precededBy: [{ officeId: 'Q18384454' }], continuedBy: [{ officeId: 'Q191954' }] }],
  ['Q3439814', { precededBy: [{ officeId: 'Q18384454' }], continuedBy: [{ officeId: 'Q191954' }] }],
  ['Q191954', { precededBy: [{ officeId: 'Q18384454' }, { officeId: 'Q5373953' }] }],
  ['Q12370487', { continuedBy: [{ officeId: 'Q2618625' }] }],
  ['Q135215773', { precededBy: [{ officeId: 'Q2618625' }], continuedBy: [{ officeId: 'Q218295' }] }],
  ['Q218295', { precededBy: [{ officeId: 'Q2618625' }, { officeId: 'Q135215773' }] }],
  ['Q58005590', { continuedBy: [{ officeId: 'Q3847454' }] }],
  ['Q58631963', { continuedBy: [{ officeId: 'Q3847454' }] }],
])

// ---- House normalization & paternal/dynastic primaryHouse selection -----------------------------

const HOUSE_EXACT_ALIASES = new Map([
  ['Capet family', 'Capetian dynasty'],
  ['Habsburg Spain', 'House of Habsburg'],
  ['House of Stewart di Darnley', 'House of Stuart'],
])

/** Normalizes sub-branch house labels to their parent dynasty name. */
export function normalizeHouseLabel(label) {
  if (typeof label !== 'string') return ''
  const trimmed = label.trim()
  if (!trimmed) return ''
  if (HOUSE_EXACT_ALIASES.has(trimmed)) return HOUSE_EXACT_ALIASES.get(trimmed)
  // "House of Bourbon in France" -> "House of Bourbon"
  const inPlace = trimmed.match(/^(House of .+?)\s+in\s+[A-Z]/u)
  if (inPlace) return normalizeHouseLabel(inPlace[1])
  // "Spanish House of Habsburg" / "Spanish House of Bourbon" -> "House of Habsburg" / "House of Bourbon"
  const regional = trimmed.match(/^(?:Spanish|French|Austrian|Polish|Norwegian|Danish|Swedish|British)\s+(House of .+)$/u)
  if (regional) return normalizeHouseLabel(regional[1])
  // "House of Glücksburg (Norway)" / "(Denmark)" / "(younger ... branch)" -> "House of Glücksburg"
  const paren = trimmed.match(/^(.+?)\s*\([^)]+\)$/u)
  if (paren && /^House of\b/u.test(paren[1])) return normalizeHouseLabel(paren[1])
  return trimmed
}

const primaryHouseIndexes = new WeakMap()

/**
 * Picks a person's canonical normalized house. When a ruler carries multiple houses, prefers
 * the dynasty shared with their parents/children (e.g. Henry IV gets House of Bourbon from
 * Antoine of Navarre & Jeanne d'Albret rather than House of Valois, while dynasty founders like
 * Harald Fairhair or George V keep the house they passed to their children).
 */
export function primaryHouseOf(pack, personId) {
  let cache = primaryHouseIndexes.get(pack)
  if (!cache) {
    cache = new Map()
    primaryHouseIndexes.set(pack, cache)
  }
  if (cache.has(personId)) return cache.get(personId)
  const person = pack.people?.[personId]
  const rawHouses = (person?.houses ?? []).map((house) => pack.houses?.[house]?.label).filter(Boolean)
  const candidates = [...new Set(rawHouses.map(normalizeHouseLabel).filter(Boolean))]
  let chosen
  if (candidates.length === 0) {
    chosen = undefined
  } else if (candidates.length === 1) {
    chosen = candidates[0]
  } else {
    const { parents, children } = familyIndex(pack)
    const houseSetOf = (id) => new Set(
      (pack.people?.[id]?.houses ?? []).map((house) => normalizeHouseLabel(pack.houses?.[house]?.label ?? '')).filter(Boolean),
    )
    const parentSets = (parents.get(personId) ?? []).map(houseSetOf)
    const childSets = (children.get(personId) ?? []).map(houseSetOf)
    let best = candidates[0]
    let bestScore = -1
    for (const candidate of candidates) {
      const parentHits = parentSets.filter((set) => set.has(candidate)).length
      const childHits = childSets.filter((set) => set.has(candidate)).length
      const score = parentHits * 2 + (childHits > 0 ? 2 + Math.min(childHits, 2) : 0)
      if (score > bestScore) {
        bestScore = score
        best = candidate
      }
    }
    chosen = best
  }
  cache.set(personId, chosen)
  return chosen
}

// ---- Place resolution (P19 birthplace / P20 deathplace, ready for Wave C packs) -----------------

function resolvePlace(pack, raw) {
  if (!raw) return null
  const id = typeof raw === 'string' ? raw : raw.id
  if (!id || typeof id !== 'string') return null
  const known = pack.places?.[id]
  const label = known?.label ?? (typeof raw === 'object' ? raw.label : null) ?? id
  const point = Array.isArray(known?.point) && known.point.length === 2 && known.point.every(Number.isFinite)
    ? [known.point[0], known.point[1]]
    : Array.isArray(raw?.point) && raw.point.length === 2 && raw.point.every(Number.isFinite)
      ? [raw.point[0], raw.point[1]]
      : undefined
  return { id, label, ...(point ? { point } : {}) }
}

/** The problems of a pack, empty when every record stands and every link resolves. */
export function lineagePackProblems(pack) {
  if (pack?.format === STUDY_LINEAGE_FORMAT) return studyLineagePackProblems(pack)
  const problems = []
  if (pack?.schemaVersion !== 1 || pack.license !== 'CC0-1.0') return ['The lineage pack does not have the expected shape.']
  for (const field of ['offices', 'houses', 'people']) {
    if (!pack[field] || typeof pack[field] !== 'object') return [`The lineage pack has no ${field}.`]
  }
  if (!Array.isArray(pack.tenures) || !Array.isArray(pack.edges)) return ['The lineage pack has no tenures or edges.']
  for (const [id, person] of Object.entries(pack.people)) {
    if (!QID_RE.test(id) || !Number.isSafeInteger(person.revision) || typeof person.label !== 'string') problems.push(`Person ${id} is not pinned.`)
    for (const house of person.houses ?? []) if (!pack.houses[house]) problems.push(`Person ${id} names an unknown house.`)
  }
  for (const [id, office] of Object.entries(pack.offices)) {
    if (!QID_RE.test(id) || Object.keys(office.realms ?? {}).length === 0) problems.push(`Office ${id} has no realm.`)
  }
  for (const tenure of pack.tenures) {
    if (!pack.people[tenure.person] || !pack.offices[tenure.office]) problems.push(`A tenure of ${tenure.person} does not resolve.`)
    if (tenure.start && tenure.end && tenure.end.year < tenure.start.year) problems.push(`A tenure of ${tenure.person} ends before it starts.`)
  }
  for (const edge of pack.edges) {
    if (!pack.people[edge.subject] || !pack.people[edge.object]) problems.push(`A ${edge.kind} edge does not resolve.`)
  }
  return problems
}

const isRecordObj = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const isSafeEntityId = (value) => typeof value === 'string' && ENTITY_ID_RE.test(value) && !FORBIDDEN_IDS.has(value)

function hasDirectedCycle(adjacency) {
  const color = new Map()
  const visit = (node) => {
    color.set(node, 1)
    for (const next of adjacency.get(node) ?? []) {
      const state = color.get(next) ?? 0
      if (state === 1) return true
      if (state === 0 && visit(next)) return true
    }
    color.set(node, 2)
    return false
  }
  for (const node of adjacency.keys()) {
    if ((color.get(node) ?? 0) === 0 && visit(node)) return true
  }
  return false
}

function humanizeEntitySlug(rawId) {
  if (typeof rawId !== 'string') return ''
  const tail = rawId.split(':').pop() ?? rawId
  return tail
    .split(/[-_]+/u)
    .filter(Boolean)
    .map((word) => word[0].toLocaleUpperCase('en-US') + word.slice(1))
    .join(' ')
}

function deriveRealmLabel(realmId, offices) {
  const matchingOffice = offices.find((office) => (
    office.realmId === realmId || (Array.isArray(office.realmIds) && office.realmIds.includes(realmId))
  ))
  if (matchingOffice && typeof matchingOffice.label === 'string') {
    const match = matchingOffice.label.match(/\bof\s+(?:the\s+)?(.+)$/iu)
    if (match && match[1].trim().length >= 2) return match[1].trim()
  }
  return humanizeEntitySlug(realmId) || realmId
}

/**
 * Validates a `minnex.study-lineage/1` document and returns a list of problem strings
 * (empty when valid, referentially intact, and acyclic).
 */
export function studyLineagePackProblems(doc) {
  if (!isRecordObj(doc) || doc.format !== STUDY_LINEAGE_FORMAT) {
    return ['The study lineage pack must have format minnex.study-lineage/1.']
  }
  const problems = []
  if (typeof doc.worldId !== 'string' || !SLUG_RE.test(doc.worldId)) problems.push('worldId must be a valid slug.')
  if (typeof doc.title !== 'string' || doc.title.trim().length === 0) problems.push('title is required.')
  for (const listName of ['offices', 'houses', 'people', 'reigns']) {
    if (!Array.isArray(doc[listName])) problems.push(`${listName} must be an array.`)
  }
  if (problems.length > 0) return problems

  const officeIds = new Set()
  const houseIds = new Set()
  const personIds = new Set()

  for (const [index, office] of doc.offices.entries()) {
    const id = office?.officeId ?? office?.id
    if (!isRecordObj(office) || !isSafeEntityId(id) || typeof office.label !== 'string' || !office.label.trim()) {
      problems.push(`offices[${index}] must provide officeId and label.`)
    } else if (officeIds.has(id)) {
      problems.push(`Duplicate officeId ${id}.`)
    } else {
      officeIds.add(id)
    }
  }
  for (const [index, house] of doc.houses.entries()) {
    const id = house?.houseId ?? house?.id
    if (!isRecordObj(house) || !isSafeEntityId(id) || typeof house.label !== 'string' || !house.label.trim()) {
      problems.push(`houses[${index}] must provide houseId and label.`)
    } else if (houseIds.has(id)) {
      problems.push(`Duplicate houseId ${id}.`)
    } else {
      houseIds.add(id)
    }
  }
  for (const [index, person] of doc.people.entries()) {
    const id = person?.personId ?? person?.id
    if (!isRecordObj(person) || !isSafeEntityId(id) || typeof person.label !== 'string' || !person.label.trim()) {
      problems.push(`people[${index}] must provide personId and label.`)
    } else if (personIds.has(id)) {
      problems.push(`Duplicate personId ${id}.`)
    } else {
      personIds.add(id)
    }
    const born = person?.birthTick ?? person?.bornTick
    const died = person?.deathTick ?? person?.diedTick
    if (born !== undefined && !Number.isSafeInteger(born)) problems.push(`people[${index}] birthTick must be an integer.`)
    if (died !== undefined && !Number.isSafeInteger(died)) problems.push(`people[${index}] deathTick must be an integer.`)
    if (Number.isSafeInteger(born) && Number.isSafeInteger(died) && born > died) {
      problems.push(`Person ${id} has birthTick after deathTick.`)
    }
  }

  const parentGraph = new Map([...personIds].map((id) => [id, []]))
  for (const person of doc.people) {
    const id = person?.personId ?? person?.id
    if (!personIds.has(id)) continue
    for (const hid of person.houseIds ?? person.houses ?? []) {
      if (!houseIds.has(hid)) problems.push(`Person ${id} references unknown house ${hid}.`)
    }
    for (const parentId of person.parentIds ?? person.parents ?? []) {
      if (!personIds.has(parentId)) problems.push(`Person ${id} references unknown parent ${parentId}.`)
      else if (parentId === id) problems.push(`Person ${id} cannot be their own parent.`)
      else parentGraph.get(parentId).push(id)
    }
    for (const childId of person.children ?? person.childIds ?? []) {
      if (!personIds.has(childId)) problems.push(`Person ${id} references unknown child ${childId}.`)
      else if (childId === id) problems.push(`Person ${id} cannot be their own child.`)
      else parentGraph.get(id).push(childId)
    }
    for (const spouseId of person.spouseIds ?? person.partners ?? person.partnerIds ?? []) {
      if (!personIds.has(spouseId)) problems.push(`Person ${id} references unknown partner ${spouseId}.`)
    }
    for (const siblingId of person.siblings ?? person.siblingIds ?? []) {
      if (!personIds.has(siblingId)) problems.push(`Person ${id} references unknown sibling ${siblingId}.`)
    }
  }
  if (hasDirectedCycle(parentGraph)) {
    problems.push('Parent-child genealogy contains a cycle.')
  }

  for (const [index, reign] of doc.reigns.entries()) {
    const personId = reign?.personId ?? reign?.person
    const officeId = reign?.officeId ?? reign?.office
    if (!isRecordObj(reign) || !personIds.has(personId) || !officeIds.has(officeId)) {
      problems.push(`reigns[${index}] does not resolve to declared personId and officeId.`)
      continue
    }
    if (reign.startTick !== undefined && reign.startTick !== null && !Number.isSafeInteger(reign.startTick)) {
      problems.push(`reigns[${index}] startTick must be an integer or null.`)
    }
    if (reign.endTick !== undefined && reign.endTick !== null && !Number.isSafeInteger(reign.endTick)) {
      problems.push(`reigns[${index}] endTick must be an integer or null.`)
    }
    if (Number.isSafeInteger(reign.startTick) && Number.isSafeInteger(reign.endTick) && reign.startTick > reign.endTick) {
      problems.push(`reigns[${index}] ends before it starts.`)
    }
  }
  return problems
}

/**
 * Normalizes a `minnex.study-lineage/1` document into the internal lineage pack graph queried by
 * `realmOffices`, `rulersAt`, `officeSuccession`, `personFamily`, `treeStart`, `treePeople`,
 * `treeRelatives`, `houseSummary`, `reignContext`, `officeHolders`, `officeSkeleton`, and `lineagePerson`.
 */
export function normalizeStudyLineagePack(doc, { calendar = null } = {}) {
  const problems = studyLineagePackProblems(doc)
  if (problems.length > 0) {
    throw new Error(`Invalid minnex.study-lineage/1 pack: ${problems.slice(0, 5).join('; ')}`)
  }

  const worldCalendar = calendar ? createWorldCalendar(calendar) : null
  const houses = Object.create(null)
  for (const house of doc.houses) {
    const id = house.houseId ?? house.id
    houses[id] = {
      label: house.label.trim(),
      ...(house.parentHouseId ? { parentHouseId: house.parentHouseId } : {}),
      ...(Number.isSafeInteger(house.foundedTick) ? { foundedTick: house.foundedTick } : {}),
      ...(Number.isSafeInteger(house.dissolvedTick) ? { dissolvedTick: house.dissolvedTick } : {}),
      ...(typeof house.colorHex === 'string' ? { colorHex: house.colorHex } : {}),
      ...(typeof house.referenceUrl === 'string' && HTTPS_URL_RE.test(house.referenceUrl) ? { referenceUrl: house.referenceUrl } : {}),
    }
  }

  const realms = Object.create(null)
  const ensureRealm = (realmId) => {
    if (!realmId || Object.hasOwn(realms, realmId)) return
    const label = deriveRealmLabel(realmId, doc.offices)
    const slugLabel = humanizeEntitySlug(realmId)
    const names = [...new Set([label, slugLabel].filter(Boolean))]
    realms[realmId] = { label, names }
  }

  const offices = Object.create(null)
  const officeRealmList = new Map()
  for (const office of doc.offices) {
    const id = office.officeId ?? office.id
    const realmIds = [
      ...(office.realmId ? [office.realmId] : []),
      ...(Array.isArray(office.realmIds) ? office.realmIds : []),
    ]
    officeRealmList.set(id, new Set(realmIds))
  }
  for (const reign of doc.reigns) {
    const officeId = reign.officeId ?? reign.office
    if (reign.realmId && officeRealmList.has(officeId)) {
      officeRealmList.get(officeId).add(reign.realmId)
    }
  }
  for (const office of doc.offices) {
    const id = office.officeId ?? office.id
    const realmIds = [...(officeRealmList.get(id) ?? [])]
    if (realmIds.length === 0) realmIds.push(id)
    const realmsMap = Object.create(null)
    for (const realmId of realmIds) {
      ensureRealm(realmId)
      realmsMap[realmId] = 'office-of-head-of-state'
    }
    const precededBy = Array.isArray(office.precededBy) ? office.precededBy.filter(isSafeEntityId) : []
    const continuedBy = Array.isArray(office.continuedBy) ? office.continuedBy.filter(isSafeEntityId) : []
    offices[id] = {
      label: office.label.trim(),
      realms: realmsMap,
      subordinate: Boolean(office.subordinate),
      ...(office.surfaceId ? { surfaceId: office.surfaceId } : {}),
      ...(precededBy.length > 0 ? { precededBy } : {}),
      ...(continuedBy.length > 0 ? { continuedBy } : {}),
      ...(typeof office.referenceUrl === 'string' && HTTPS_URL_RE.test(office.referenceUrl) ? { referenceUrl: office.referenceUrl } : {}),
    }
  }

  const places = Object.create(null)
  const ensurePlace = (rawPlace) => {
    if (!rawPlace) return undefined
    if (typeof rawPlace === 'string') {
      if (!Object.hasOwn(places, rawPlace)) {
        places[rawPlace] = { label: humanizeEntitySlug(rawPlace) || rawPlace }
      }
      return rawPlace
    }
    if (isRecordObj(rawPlace) && typeof rawPlace.id === 'string') {
      if (!Object.hasOwn(places, rawPlace.id)) {
        places[rawPlace.id] = {
          label: typeof rawPlace.label === 'string' && rawPlace.label.trim() ? rawPlace.label.trim() : humanizeEntitySlug(rawPlace.id),
          ...(Array.isArray(rawPlace.point) && rawPlace.point.length === 2 ? { point: [rawPlace.point[0], rawPlace.point[1]] } : {}),
        }
      }
      return rawPlace.id
    }
    return undefined
  }

  const people = Object.create(null)
  const citizenMap = new Map()
  for (const person of doc.people) {
    const id = person.personId ?? person.id
    const bornTick = person.birthTick ?? person.bornTick
    const diedTick = person.deathTick ?? person.diedTick
    const birthplace = ensurePlace(person.birthPlaceId ?? person.birthplace)
    const deathplace = ensurePlace(person.deathPlaceId ?? person.deathplace)
    const personHouses = (person.houseIds ?? person.houses ?? []).filter((hid) => Object.hasOwn(houses, hid))
    const aliases = Array.isArray(person.aliases)
      ? person.aliases.filter((alias) => typeof alias === 'string' && alias.trim().length > 0).map((alias) => alias.trim())
      : []
    const summary = typeof person.summary === 'string' && person.summary.trim().length > 0 ? person.summary.trim() : undefined
    const referenceUrl = typeof person.referenceUrl === 'string' && HTTPS_URL_RE.test(person.referenceUrl) ? person.referenceUrl : undefined
    const sex = normalizeLineageSex(person.sex)
    citizenMap.set(id, new Set())
    people[id] = {
      label: person.label.trim(),
      revision: 1,
      houses: personHouses,
      ...(sex ? { sex: sex === 'male' ? 'm' : 'f' } : {}),
      ...(Number.isSafeInteger(bornTick) ? { born: { year: bornTick, precision: 9 } } : {}),
      ...(Number.isSafeInteger(diedTick) ? { died: { year: diedTick, precision: 9 } } : {}),
      ...(birthplace ? { birthplace } : {}),
      ...(deathplace ? { deathplace } : {}),
      ...(aliases.length > 0 ? { aliases } : {}),
      ...(summary ? { summary } : {}),
      ...(referenceUrl ? { referenceUrl } : {}),
    }
  }

  const edges = []
  const seenEdges = new Map()
  const addEdge = (kind, subject, object, extra = null) => {
    if (!Object.hasOwn(people, subject) || !Object.hasOwn(people, object) || subject === object) return
    const [a, b] = kind === 'parent-of' ? [subject, object] : (subject < object ? [subject, object] : [object, subject])
    const key = `${kind}|${a}|${b}`
    const existing = seenEdges.get(key)
    if (existing) {
      if (extra?.adopted) existing.adopted = true
      return
    }
    const edge = { kind, subject: a, object: b, ...(extra?.adopted ? { adopted: true } : {}) }
    seenEdges.set(key, edge)
    edges.push(edge)
  }

  for (const person of doc.people) {
    const id = person.personId ?? person.id
    const adoptedSet = new Set(Array.isArray(person.adoptedParentIds) ? person.adoptedParentIds : [])
    for (const parentId of person.parentIds ?? person.parents ?? []) {
      addEdge('parent-of', parentId, id, adoptedSet.has(parentId) ? { adopted: true } : null)
    }
    for (const adoptedParentId of adoptedSet) {
      addEdge('parent-of', adoptedParentId, id, { adopted: true })
    }
    if (adoptedSet.size > 0) {
      const validAdopted = [...adoptedSet].filter((pid) => Object.hasOwn(people, pid) && pid !== id).sort()
      if (validAdopted.length > 0) people[id].adoptedParentIds = validAdopted
    }
    for (const childId of person.children ?? person.childIds ?? []) addEdge('parent-of', id, childId)
    for (const partnerId of person.spouseIds ?? person.partners ?? person.partnerIds ?? []) addEdge('partner-of', id, partnerId)
    for (const siblingId of person.siblings ?? person.siblingIds ?? []) addEdge('sibling-of', id, siblingId)
  }

  const tenures = []
  for (const reign of doc.reigns) {
    const personId = reign.personId ?? reign.person
    const officeId = reign.officeId ?? reign.office
    const replaces = reign.precededByPersonId ?? reign.replaces
    const replacedBy = reign.succeededByPersonId ?? reign.replacedBy
    const startTick = reign.startTick
    const endTick = reign.endTick
    const tenure = {
      person: personId,
      office: officeId,
      ...(Number.isSafeInteger(startTick) ? { start: { year: startTick, precision: 9 } } : {}),
      ...(Number.isSafeInteger(endTick) ? { end: { year: endTick, precision: 9 } } : {}),
      ...(typeof reign.heldAs === 'string' && reign.heldAs.trim() ? { heldAs: reign.heldAs.trim() } : {}),
      ...(replaces && Object.hasOwn(people, replaces) ? { replaces } : {}),
      ...(replacedBy && Object.hasOwn(people, replacedBy) ? { replacedBy } : {}),
      ...(typeof reign.referenceUrl === 'string' && HTTPS_URL_RE.test(reign.referenceUrl) ? { referenceUrl: reign.referenceUrl } : {}),
    }
    tenures.push(tenure)
    const realmSet = citizenMap.get(personId)
    if (realmSet) {
      if (reign.realmId) realmSet.add(reign.realmId)
      for (const realmId of Object.keys(offices[officeId]?.realms ?? {})) realmSet.add(realmId)
    }
  }

  for (const [personId, realmSet] of citizenMap) {
    if (realmSet.size > 0) people[personId].citizenOf = [...realmSet]
  }

  return {
    schemaVersion: 1,
    format: STUDY_LINEAGE_FORMAT,
    worldId: doc.worldId,
    version: doc.version ?? '1.0.0',
    title: doc.title.trim(),
    source: typeof doc.source === 'string' && doc.source.trim() ? doc.source.trim() : doc.title.trim(),
    license: typeof doc.license === 'string' ? doc.license : (doc.license?.spdx ?? 'local'),
    ...(worldCalendar ? { formatTick: (tick) => worldCalendar.formatTick(tick) } : {}),
    realms,
    places,
    offices,
    houses,
    people,
    tenures,
    edges,
  }
}

function startYear(tenure) {
  return tenure.start?.year ?? tenure.end?.year ?? null
}

// How long a life or an open term can run when nothing says when it ended.
const LONGEST_LIFE = 90
const LONGEST_OPEN_TERM = 60

// When a tenure can have been: its own dates, else the holder's life. This is only for finding
// and ordering a holder; a date Wikidata does not give is never shown as a tenure's. A term with
// a start and no end runs to the holder's death, or for the living, on to today.
function reach(pack, tenure) {
  const { born, died } = pack.people[tenure.person]
  if (tenure.start || tenure.end) {
    const start = tenure.start?.year ?? died?.year ?? tenure.end.year
    const end = tenure.end?.year ?? died?.year ?? start + LONGEST_OPEN_TERM
    return { start: Math.min(start, end), end }
  }
  if (!born && !died) return { start: null, end: null }
  return { start: born?.year ?? died.year - LONGEST_LIFE, end: died?.year ?? born.year + LONGEST_LIFE }
}

function overlaps(pack, tenure, from, to) {
  const { start, end } = reach(pack, tenure)
  if (start === null) return false
  return (to === undefined || start <= to) && (from === undefined || end >= from)
}

// ---- Stitched track registry (cached once per pack, zero mutation of pack) ----------------------

const MONARCHIC_TITLE_RE = /\b(?:king|queen|monarch|emperor|empress|tsar|sultan|khan|khagan|caliph|shah|emir|amir|prince|duke|count|pharaoh|sovereign|raja|rajah|maharaja|negus|shogun)\b/iu
const CO_OFFICE_RE = /\b(?:co-prince|military leader|consul)\b/iu

const trackIndexes = new WeakMap()

function effectiveRealmsOf(pack, officeId) {
  const office = pack.offices[officeId]
  if (!office) return {}
  const extra = EXTRA_OFFICE_REALMS.get(officeId)
  if (!extra) return office.realms ?? {}
  const realms = { ...(office.realms ?? {}) }
  for (const entry of extra) {
    const realmId = typeof entry === 'string' ? entry : entry.id
    const relation = typeof entry === 'string' ? 'reviewed' : (entry.relation ?? 'reviewed')
    if (!Object.hasOwn(realms, realmId)) realms[realmId] = relation
  }
  return realms
}

function canonicalBaseOffice(pack, officeId) {
  const mapped = SAME_OFFICE.get(officeId)
  if (mapped && Object.hasOwn(pack.offices, mapped)) return mapped
  return officeId
}

function trackRegistry(pack) {
  if (trackIndexes.has(pack)) return trackIndexes.get(pack)

  // Group SAME_OFFICE aliases into their primary base office.
  const baseAliases = new Map()
  for (const id of Object.keys(pack.offices ?? {})) {
    const primary = canonicalBaseOffice(pack, id)
    if (!baseAliases.has(primary)) baseAliases.set(primary, [])
    baseAliases.get(primary).push(id)
  }

  // Tenures grouped by canonical base office, preserving original `sourceOffice` and `heldAs`.
  const baseTenures = new Map()
  for (const tenure of pack.tenures ?? []) {
    if (!Object.hasOwn(pack.offices, tenure.office)) continue
    const primary = canonicalBaseOffice(pack, tenure.office)
    if (!baseTenures.has(primary)) baseTenures.set(primary, [])
    baseTenures.get(primary).push({
      ...tenure,
      sourceOffice: tenure.office,
      ...(tenure.office !== primary && !tenure.heldAs ? { heldAs: tenure.office } : {}),
    })
  }

  // Span summary per base office (for automatic same-realm stitching and regime links).
  const baseSpan = new Map()
  for (const [id, list] of baseTenures) {
    const dated = list.filter((tenure) => startYear(tenure) !== null)
    const starts = dated.map(startYear)
    const ends = dated.map((tenure) => tenure.end?.year ?? startYear(tenure))
    baseSpan.set(id, {
      count: list.length,
      datedCount: dated.length,
      minStart: starts.length > 0 ? minNumber(starts) : null,
      maxEnd: ends.length > 0 ? maxNumber(ends) : null,
    })
  }

  const tracksById = new Map()
  const officeToTrack = new Map()
  const claimedInAuto = new Set()

  // 1. Register curated constitutional crown tracks when their primary office exists in pack.
  for (const spec of CURATED_TRACKS) {
    if (!Object.hasOwn(pack.offices, spec.id)) continue
    const presentMembers = spec.members.filter((member) => Object.hasOwn(pack.offices, member.officeId))
    if (presentMembers.length === 0) continue
    const track = {
      id: spec.id,
      label: spec.label,
      curated: true,
      members: presentMembers,
      aliases: spec.aliases.filter((id) => Object.hasOwn(pack.offices, id)),
      extraRealms: spec.realms ?? [],
      precededBySpecs: spec.precededBy ?? [],
      continuedBySpecs: spec.continuedBy ?? [],
    }
    tracksById.set(track.id, track)
    for (const alias of track.aliases) {
      officeToTrack.set(alias, track.id)
      claimedInAuto.add(alias)
    }
    for (const member of presentMembers) claimedInAuto.add(member.officeId)
  }

  // 2. Automatic same-realm stitching: for any realm with >= 2 abutting sovereign
  //    `office-of-head-of-state` offices (same constitutional kind, sole/primary head-of-state
  //    realm, non-co-office, abutting chronologically), stitch them into one continuous track.
  const headByRealm = new Map()
  for (const id of Object.keys(pack.offices ?? {})) {
    if (canonicalBaseOffice(pack, id) !== id || claimedInAuto.has(id)) continue
    const office = pack.offices[id]
    if (isSubordinateOffice(office) || CO_OFFICE_RE.test(office.label)) continue
    const headRealms = Object.entries(office.realms ?? {})
      .filter(([, kind]) => kind === 'office-of-head-of-state')
      .map(([realmId]) => realmId)
    // Multi-empire / dual-monarchy crowns (King of Kings, Austria-Hungary, Poland-Lithuania)
    // span distinct head-of-state realms and must not be merged automatically.
    if (headRealms.length !== 1) continue
    const realmId = headRealms[0]
    const span = baseSpan.get(id)
    if (!span || span.datedCount === 0) continue
    if (!headByRealm.has(realmId)) headByRealm.set(realmId, [])
    headByRealm.get(realmId).push({
      id,
      label: office.label,
      monarchic: MONARCHIC_TITLE_RE.test(office.label),
      ...span,
    })
  }

  for (const [realmId, candidates] of headByRealm) {
    if (candidates.length < 2) continue
    // Group by constitutional kind (monarchic vs non-monarchic) so regime breaks stay distinct.
    for (const isMonarchic of [true, false]) {
      const group = candidates
        .filter((candidate) => candidate.monarchic === isMonarchic && !claimedInAuto.has(candidate.id))
        .sort((left, right) => left.minStart - right.minStart || left.maxEnd - right.maxEnd || left.id.localeCompare(right.id))
      if (group.length < 2) continue

      // Chain abutting / transitioning pairs (gap <= 5 years and not parallel duplicates).
      const runs = [[group[0]]]
      for (let index = 1; index < group.length; index += 1) {
        const next = group[index]
        const currentRun = runs[runs.length - 1]
        const prev = currentRun[currentRun.length - 1]
        const gap = next.minStart - prev.maxEnd
        const overlap = Math.max(0, Math.min(prev.maxEnd, next.maxEnd) - Math.max(prev.minStart, next.minStart))
        const shorter = Math.max(1, Math.min(prev.maxEnd - prev.minStart, next.maxEnd - next.minStart))
        const abuts = gap <= 5 && next.maxEnd > prev.maxEnd && (overlap / shorter) < 0.5
        if (abuts) currentRun.push(next)
        else runs.push([next])
      }

      for (const run of runs) {
        if (run.length < 2) continue
        // Pick the most recognizable office (most holders, tie-broken by latest span) as canonical id.
        const primary = [...run].sort((left, right) => right.datedCount - left.datedCount || right.maxEnd - left.maxEnd || left.id.localeCompare(right.id))[0]
        const track = {
          id: primary.id,
          label: primary.label,
          curated: false,
          members: run.map((entry) => ({ officeId: entry.id })),
          aliases: run.map((entry) => entry.id),
          extraRealms: [realmId],
          precededBySpecs: [],
          continuedBySpecs: [],
        }
        tracksById.set(track.id, track)
        for (const entry of run) {
          officeToTrack.set(entry.id, track.id)
          claimedInAuto.add(entry.id)
        }
      }
    }
  }

  const registry = { baseAliases, baseTenures, baseSpan, tracksById, officeToTrack, resolvedTracks: new Map() }
  trackIndexes.set(pack, registry)
  return registry
}

// Resolves any office QID (including SAME_OFFICE aliases and stitched track components) to its
// canonical track/office ID, or null if not in pack.
function resolveCanonicalOfficeId(pack, officeId) {
  if (!officeId || !Object.hasOwn(pack.offices ?? {}, officeId)) return null
  const base = canonicalBaseOffice(pack, officeId)
  const { officeToTrack } = trackRegistry(pack)
  return officeToTrack.get(base) ?? base
}

function tenureMatchesMemberFilter(tenure, member) {
  const year = startYear(tenure)
  if (year === null) return true
  if (member.minStart !== undefined && year < member.minStart) return false
  if (member.maxStart !== undefined && year > member.maxStart) return false
  return true
}

function tenureSpanContains(outer, inner) {
  const oStart = startYear(outer)
  const iStart = startYear(inner)
  if (oStart === null || iStart === null) return false
  if (iStart < oStart) return false
  const oEnd = outer.end?.year ?? null
  const iEnd = inner.end?.year ?? null
  if (oEnd === null) return iEnd === null ? iStart === oStart : iStart === oStart
  return iEnd === null ? iStart === oStart : iEnd <= oEnd
}

// Merge contiguous/overlapping tenures of the same person on one stitched track into a single
// unified reign carrying honest per-office `titles[]`, while preserving non-contiguous separate
// reigns (e.g. Swein Forkbeard 986–995 and 1000–1014, Ferdinand VII 1808 and 1814–1833).
function unifyContiguousTenures(pack, datedTenures) {
  // Group per person, sort chronologically, then coalesce touching/overlapping segments.
  const byPerson = new Map()
  for (const tenure of datedTenures) {
    if (!byPerson.has(tenure.person)) byPerson.set(tenure.person, [])
    byPerson.get(tenure.person).push(tenure)
  }

  const unified = []
  for (const [personId, list] of byPerson) {
    const sorted = [...list].sort((left, right) => (
      startYear(left) - startYear(right)
      || (left.end?.year ?? Infinity) - (right.end?.year ?? Infinity)
      || Number(Boolean(left.heldAs)) - Number(Boolean(right.heldAs))
      || left.sourceOffice.localeCompare(right.sourceOffice)
    ))

    // Drop redundant SAME_OFFICE alias tenures completely covered by a primary tenure of the same span.
    const deduped = []
    for (const candidate of sorted) {
      const coveredByPrimary = candidate.heldAs && sorted.some((other) => (
        other !== candidate
        && !other.heldAs
        && canonicalBaseOffice(pack, other.sourceOffice) === canonicalBaseOffice(pack, candidate.sourceOffice)
        && tenureSpanContains(other, candidate)
      ))
      if (coveredByPrimary) {
        const primary = sorted.find((other) => (
          other !== candidate
          && !other.heldAs
          && canonicalBaseOffice(pack, other.sourceOffice) === canonicalBaseOffice(pack, candidate.sourceOffice)
          && tenureSpanContains(other, candidate)
        ))
        if (primary) {
          primary.replaces ??= candidate.replaces
          primary.replacedBy ??= candidate.replacedBy
        }
        continue
      }
      deduped.push(candidate)
    }

    // Check whether two adjacent tenures of the same person should unify.
    const clusters = []
    for (const tenure of deduped) {
      const prevCluster = clusters[clusters.length - 1]
      if (!prevCluster) {
        clusters.push([tenure])
        continue
      }
      const prevEnd = prevCluster.reduce((max, item) => Math.max(max, item.end?.year ?? startYear(item)), -Infinity)
      const nextStart = startYear(tenure)
      const sameOfficeOnly = prevCluster.every((item) => item.sourceOffice === tenure.sourceOffice)
      // Unify when tenures overlap or abut (<= 1 year across different titles, or touching in the
      // same year on the same office such as Philip V 1714–1724 & 1724–1746 or two back-to-back terms).
      const contiguous = sameOfficeOnly ? nextStart <= prevEnd : nextStart <= prevEnd + 1
      if (contiguous) {
        prevCluster.push(tenure)
      } else {
        clusters.push([tenure])
      }
    }

    for (const cluster of clusters) {
      if (cluster.length === 1) {
        unified.push(cluster[0])
        continue
      }
      // Build honest non-duplicate titles[] ordered chronologically.
      const titles = []
      for (const item of cluster) {
        const titleSpan = {
          officeId: item.sourceOffice,
          label: pack.offices[item.sourceOffice]?.label ?? item.sourceOffice,
          ...(item.start ? { start: item.start } : {}),
          ...(item.end ? { end: item.end } : {}),
        }
        const duplicate = titles.some((existing) => (
          existing.officeId === titleSpan.officeId
          && existing.start?.year === titleSpan.start?.year
          && existing.end?.year === titleSpan.end?.year
        ))
        if (!duplicate) titles.push(titleSpan)
      }
      const starts = cluster.filter((item) => item.start).sort((a, b) => a.start.year - b.start.year)
      const maxClusterStart = maxBy(cluster, startYear)
      const hasOpenEnd = cluster.some((item) => item.start && !item.end && startYear(item) === maxClusterStart)
      const ends = cluster.filter((item) => item.end).sort((a, b) => a.end.year - b.end.year)
      const start = starts[0]?.start
      const end = hasOpenEnd ? undefined : ends.at(-1)?.end
      const replaces = cluster.map((item) => item.replaces).find((id) => id && id !== personId)
      const replacedBy = [...cluster].reverse().map((item) => item.replacedBy).find((id) => id && id !== personId)
      const heldAs = cluster.every((item) => item.heldAs) ? cluster[0].heldAs : undefined
      unified.push({
        person: personId,
        office: cluster[0].office,
        sourceOffice: cluster[0].sourceOffice,
        ...(start ? { start } : {}),
        ...(end ? { end } : {}),
        ...(heldAs ? { heldAs } : {}),
        ...(replaces ? { replaces } : {}),
        ...(replacedBy ? { replacedBy } : {}),
        ...(titles.length > 1 ? { titles } : {}),
      })
    }
  }
  return unified
}

function buildRegimeLinks(pack, specs) {
  if (!specs || specs.length === 0) return undefined
  const { tracksById, baseSpan } = trackRegistry(pack)
  const links = []
  const seen = new Set()
  for (const spec of specs) {
    const resolvedId = resolveCanonicalOfficeId(pack, spec.officeId)
    if (!resolvedId || seen.has(resolvedId)) continue
    seen.add(resolvedId)
    const track = tracksById.get(resolvedId)
    const label = track?.label ?? pack.offices[resolvedId]?.label
    if (!label) continue
    let startYearVal = spec.minStart
    let endYearVal = spec.maxEnd
    if (track) {
      const mins = []
      const maxs = []
      for (const member of track.members) {
        const span = baseSpan.get(member.officeId)
        if (!span) continue
        if (span.minStart !== null) {
          mins.push(member.minStart !== undefined ? Math.max(span.minStart, member.minStart) : span.minStart)
        }
        if (span.maxEnd !== null) {
          maxs.push(member.maxStart !== undefined ? Math.min(span.maxEnd, member.maxStart) : span.maxEnd)
        }
      }
      if (startYearVal === undefined && mins.length > 0) startYearVal = minNumber(mins)
      if (endYearVal === undefined && maxs.length > 0) endYearVal = maxNumber(maxs)
    } else {
      const span = baseSpan.get(resolvedId)
      if (startYearVal === undefined && span?.minStart !== null && span?.minStart !== undefined) startYearVal = span.minStart
      if (endYearVal === undefined && span?.maxEnd !== null && span?.maxEnd !== undefined) endYearVal = span.maxEnd
    }
    links.push({
      officeId: resolvedId,
      label,
      ...(startYearVal !== undefined ? { startYear: startYearVal } : {}),
      ...(endYearVal !== undefined ? { endYear: endYearVal } : {}),
    })
  }
  return links.length > 0 ? links : undefined
}

// Resolves a canonical office or stitched track once per pack into its ordered dated tenures,
// quarantined undated tenures, realms, stitchedOffices, and precededBy / continuedBy regime links.
function resolveTrack(pack, officeId) {
  const canonicalId = resolveCanonicalOfficeId(pack, officeId)
  if (!canonicalId) return null
  const registry = trackRegistry(pack)
  if (registry.resolvedTracks.has(canonicalId)) return registry.resolvedTracks.get(canonicalId)

  const track = registry.tracksById.get(canonicalId)
  const members = track ? track.members : [{ officeId: canonicalId }]
  const label = track ? track.label : pack.offices[canonicalId].label

  // Collect raw tenures from every component office (including SAME_OFFICE aliases).
  // Track everyone holding ANY dated tenure on ANY component office (unfiltered) so undated
  // strays like Louis-Philippe I on King of France are dropped cleanly.
  const anyDatedOnTrack = new Set()
  const collectedDated = []
  const collectedUndated = []

  for (const member of members) {
    const raw = registry.baseTenures.get(member.officeId) ?? []
    const isTimeSliced = member.minStart !== undefined || member.maxStart !== undefined
    for (const tenure of raw) {
      if (startYear(tenure) !== null) {
        anyDatedOnTrack.add(tenure.person)
        if (tenureMatchesMemberFilter(tenure, member)) {
          collectedDated.push({ ...tenure })
        }
      } else if (!isTimeSliced) {
        collectedUndated.push({ ...tenure })
      }
    }
  }

  // Unify contiguous per-ruler tenures across stitched titles and sort chronologically.
  const unifiedDated = inSuccessionOrder(pack, unifyContiguousTenures(pack, collectedDated))

  // Quarantine remaining undated tenures, dropping anyone who already holds a dated tenure on
  // the track (e.g. Louis-Philippe I in France, Mary II / Anne via Q114495999 in England).
  const seenUndated = new Set()
  const quarantinedUndated = []
  for (const tenure of collectedUndated) {
    if (anyDatedOnTrack.has(tenure.person) || seenUndated.has(tenure.person)) continue
    seenUndated.add(tenure.person)
    quarantinedUndated.push(tenure)
  }
  quarantinedUndated.sort((left, right) => (
    (reach(pack, left).end ?? Infinity) - (reach(pack, right).end ?? Infinity)
    || left.person.localeCompare(right.person)
  ))

  // Union realms across component offices + reviewed extra realms.
  const realmSet = new Set()
  for (const realmId of track?.extraRealms ?? []) realmSet.add(realmId)
  for (const member of members) {
    for (const realmId of Object.keys(effectiveRealmsOf(pack, member.officeId))) realmSet.add(realmId)
  }

  // Stitched component offices (when >= 2 distinct offices form the track).
  const stitchedOffices = members.length > 1
    ? members.map((member) => ({ id: member.officeId, label: pack.offices[member.officeId]?.label ?? member.officeId }))
    : undefined

  // Constitutional regime links (curated Earth tracks + custom-world office precededBy/continuedBy).
  const standaloneLinks = STANDALONE_REGIME_LINKS.get(canonicalId)
  const officeRecord = pack.offices[canonicalId]
  const officePreceded = Array.isArray(officeRecord?.precededBy)
    ? officeRecord.precededBy.map((id) => ({ officeId: id }))
    : undefined
  const officeContinued = Array.isArray(officeRecord?.continuedBy)
    ? officeRecord.continuedBy.map((id) => ({ officeId: id }))
    : undefined
  const precededBy = buildRegimeLinks(pack, track ? track.precededBySpecs : (standaloneLinks?.precededBy ?? officePreceded))
  const continuedBy = buildRegimeLinks(pack, track ? track.continuedBySpecs : (standaloneLinks?.continuedBy ?? officeContinued))

  const resolved = {
    id: canonicalId,
    label,
    stitched: Boolean(stitchedOffices && stitchedOffices.length > 1),
    members,
    realms: [...realmSet],
    dated: unifiedDated,
    undated: quarantinedUndated,
    total: unifiedDated.length + quarantinedUndated.length,
    ...(stitchedOffices ? { stitchedOffices } : {}),
    ...(precededBy ? { precededBy } : {}),
    ...(continuedBy ? { continuedBy } : {}),
  }
  registry.resolvedTracks.set(canonicalId, resolved)
  return resolved
}

// Dated tenures in time order, then each undated one placed right after the holder it replaced
// or right before the holder who replaced it, as Wikidata's own succession records say. One
// nothing links to falls where the holder's death puts it, and without one goes last.
function inSuccessionOrder(pack, tenures) {
  const dated = tenures.filter((tenure) => startYear(tenure) !== null)
    .sort((left, right) => startYear(left) - startYear(right) || (left.end?.year ?? Infinity) - (right.end?.year ?? Infinity) || left.person.localeCompare(right.person))
  // The same year can hold two reigns, and the year alone cannot tell which came first. Wikidata
  // can, when one tenure names the other as the holder it replaced.
  for (let index = 0; index < dated.length; index += 1) {
    const tenure = dated[index]
    const predecessor = dated.findIndex((candidate) => candidate.person === tenure.replaces && startYear(candidate) === startYear(tenure))
    if (predecessor > index) dated.splice(index, 0, ...dated.splice(predecessor, 1))
  }
  const order = [...dated]
  const undated = tenures.filter((tenure) => startYear(tenure) === null).sort((left, right) => (reach(pack, left).end ?? Infinity) - (reach(pack, right).end ?? Infinity) || left.person.localeCompare(right.person))
  let pending = undated
  for (let pass = 0; pass < 3 && pending.length > 0; pass += 1) {
    const left = []
    for (const tenure of pending) {
      const after = order.findLastIndex((candidate) => candidate.person === tenure.replaces || candidate.replacedBy === tenure.person)
      const before = order.findIndex((candidate) => candidate.person === tenure.replacedBy || candidate.replaces === tenure.person)
      if (after !== -1) order.splice(after + 1, 0, tenure)
      else if (before !== -1) order.splice(before, 0, tenure)
      else left.push(tenure)
    }
    pending = left
  }
  for (const tenure of pending) {
    const end = reach(pack, tenure).end
    const before = end === null ? -1 : order.findIndex((candidate) => (reach(pack, candidate).start ?? Infinity) > end)
    order.splice(before === -1 ? order.length : before, 0, tenure)
  }
  return order
}

function holderRecord(pack, tenure) {
  const person = pack.people[tenure.person]
  const primaryHouse = primaryHouseOf(pack, tenure.person)
  const sex = normalizeLineageSex(person.sex)
  return {
    id: tenure.person,
    label: person.label,
    ...(sex ? { sex } : {}),
    ...(tenure.start ? { start: tenure.start } : {}),
    ...(tenure.end ? { end: tenure.end } : {}),
    ...(tenure.heldAs ? { heldAs: tenure.heldAs } : {}),
    ...(tenure.replaces && pack.people[tenure.replaces] ? { follows: tenure.replaces } : {}),
    houses: (person.houses ?? []).map((house) => pack.houses[house].label),
    ...(primaryHouse ? { primaryHouse } : {}),
    ...(tenure.titles && tenure.titles.length > 0 ? { titles: tenure.titles } : {}),
  }
}

/**
 * The holders of an office (or stitched crown track) in chronological order. Undated tenures are
 * quarantined out of `holders[]` into `undatedHolders[]` (dropping undated strays for people who
 * already hold a dated tenure on the track). With `from` or `to`, only tenures overlapping those
 * years are shown, while `total` records the full line count.
 */
export function officeSuccession(pack, officeId, { from, to } = {}) {
  const resolved = resolveTrack(pack, officeId)
  if (!resolved) return null
  const unbounded = from === undefined && to === undefined
  const shownDated = unbounded ? resolved.dated : resolved.dated.filter((tenure) => overlaps(pack, tenure, from, to))
  const shownUndated = unbounded ? resolved.undated : resolved.undated.filter((tenure) => overlaps(pack, tenure, from, to))
  return {
    id: resolved.id,
    label: resolved.label,
    realms: resolved.realms,
    holders: shownDated.map((tenure) => holderRecord(pack, tenure)),
    undatedHolders: shownUndated.map((tenure) => holderRecord(pack, tenure)),
    total: resolved.total,
    ...(resolved.stitchedOffices ? { stitchedOffices: resolved.stitchedOffices } : {}),
    ...(resolved.precededBy ? { precededBy: resolved.precededBy } : {}),
    ...(resolved.continuedBy ? { continuedBy: resolved.continuedBy } : {}),
  }
}

// The realm's own head of state first, then its other offices, then those under a ruler.
function officeRank(office, realmId, realmsMap) {
  if (isSubordinateOffice(office)) return 2
  const relation = (realmsMap ?? office.realms)[realmId]
  return relation === 'applies-to-jurisdiction' ? 1 : 0
}

/** The offices of a realm, its head of state first and then by holders, each with its holder count. */
export function realmOffices(pack, realmId) {
  if (!realmId || typeof realmId !== 'string') return []
  const byTrack = new Map()
  for (const [id, office] of Object.entries(pack.offices ?? {})) {
    const realms = effectiveRealmsOf(pack, id)
    if (!Object.hasOwn(realms, realmId)) continue
    const canonicalId = resolveCanonicalOfficeId(pack, id)
    if (!canonicalId) continue
    const resolved = resolveTrack(pack, canonicalId)
    if (!resolved) continue
    const rank = officeRank(office, realmId, realms)
    const existing = byTrack.get(canonicalId)
    if (!existing || rank < existing.rank) {
      byTrack.set(canonicalId, {
        id: resolved.id,
        label: resolved.label,
        holders: resolved.total,
        rank,
      })
    }
  }
  // Ensure curated tracks explicitly claiming this realm (e.g. Spain -> Q766543, France -> Q70972)
  // are attached at sovereign rank 0.
  const { tracksById } = trackRegistry(pack)
  for (const track of tracksById.values()) {
    if (!track.extraRealms.includes(realmId)) continue
    const resolved = resolveTrack(pack, track.id)
    if (!resolved) continue
    const existing = byTrack.get(track.id)
    if (!existing || existing.rank > 0) {
      byTrack.set(track.id, {
        id: resolved.id,
        label: resolved.label,
        holders: resolved.total,
        rank: 0,
      })
    }
  }
  return [...byTrack.values()]
    .sort((left, right) => left.rank - right.rank || right.holders - left.holders || left.label.localeCompare(right.label))
    .map(({ rank, ...office }) => office)
}

/** One person with their dates, houses, biographical places, offices and nearest family. */
export function lineagePerson(pack, personId) {
  if (!Object.hasOwn(pack.people, personId)) return null
  const person = pack.people[personId]
  const name = (id) => ({ id, label: pack.people[id].label })
  const edges = pack.edges.filter((edge) => edge.subject === personId || edge.object === personId)
  const primaryHouse = primaryHouseOf(pack, personId)
  const birthplace = resolvePlace(pack, person.birthplace)
  const deathplace = resolvePlace(pack, person.deathplace)
  const sex = normalizeLineageSex(person.sex)
  const { adopted } = familyIndex(pack)
  const isAdopted = (parentId, childId) => Boolean(adopted.get(childId)?.has(parentId))
  return {
    id: personId,
    label: person.label,
    ...(sex ? { sex } : {}),
    ...(person.aliases?.length ? { aliases: person.aliases } : {}),
    ...(person.summary ? { summary: person.summary } : {}),
    ...(person.referenceUrl ? { referenceUrl: person.referenceUrl } : {}),
    ...(person.enwiki ? { enwiki: person.enwiki } : {}),
    ...(pack.worldId ? { worldId: pack.worldId } : {}),
    ...(pack.source ? { source: pack.source } : {}),
    ...(person.born ? { born: person.born } : {}),
    ...(person.died ? { died: person.died } : {}),
    birthplace,
    deathplace,
    houses: (person.houses ?? []).map((house) => pack.houses[house].label),
    ...(primaryHouse ? { primaryHouse } : {}),
    offices: pack.tenures.filter((tenure) => tenure.person === personId).map((tenure) => ({
      id: tenure.office,
      label: pack.offices[tenure.office].label,
      ...(tenure.start ? { start: tenure.start } : {}),
      ...(tenure.end ? { end: tenure.end } : {}),
    })),
    parents: edges
      .filter((edge) => edge.kind === 'parent-of' && edge.object === personId)
      .map((edge) => ({ ...name(edge.subject), ...(isAdopted(edge.subject, personId) ? { adopted: true } : {}) })),
    children: edges
      .filter((edge) => edge.kind === 'parent-of' && edge.subject === personId)
      .map((edge) => ({ ...name(edge.object), ...(isAdopted(personId, edge.object) ? { adopted: true } : {}) })),
    partners: edges.filter((edge) => edge.kind === 'partner-of').map((edge) => name(edge.subject === personId ? edge.object : edge.subject)),
  }
}

/**
 * The earliest and latest astronomical years a Wikidata date can cover given its precision:
 * 6 millennium, 7 century, 8 decade, 9+ exact year.
 */
export function dateBounds(date) {
  const { year, precision = 9 } = date
  if (precision >= 9) return { min: year, max: year }
  if (precision === 8) {
    if (year > 0) {
      const start = Math.floor(year / 10) * 10
      return { min: start, max: start + 9 }
    }
    const bce = 1 - year
    const decade = Math.floor(bce / 10) * 10
    return { min: 1 - (decade + 9), max: Math.min(0, 1 - decade) }
  }
  if (precision === 7) {
    if (year > 0) {
      const century = Math.ceil(year / 100)
      return { min: (century - 1) * 100 + 1, max: century * 100 }
    }
    const century = Math.ceil((1 - year) / 100)
    return { min: 1 - century * 100, max: -((century - 1) * 100) || 0 }
  }
  if (precision === 6) {
    if (year > 0) {
      const millennium = Math.ceil(year / 1000)
      return { min: (millennium - 1) * 1000 + 1, max: millennium * 1000 }
    }
    const millennium = Math.ceil((1 - year) / 1000)
    return { min: 1 - millennium * 1000, max: -((millennium - 1) * 1000) || 0 }
  }
  return { min: year, max: year }
}

/** True only when even the coarse precision bounds of birth and death cannot overlap in order. */
export function isImpossibleLife(born, died) {
  if (!born || !died) return false
  return dateBounds(died).max < dateBounds(born).min
}

// Era-prioritized Norwegian realm QIDs for Monarch of Norway (Q1294765) across all 1,150 years.
function norwayRealmIdsForSpan(from, to, year) {
  // Primary realm matching the midpoint year comes first, followed by other realms overlapping
  // [from, to] in order of overlap duration, keeping Q20 ahead of stray union rows post-1905.
  const scores = new Map()
  for (const band of NORWAY_REALM_BANDS) {
    const overlap = Math.min(band.end, to) - Math.max(band.start, from)
    if (overlap < 0) continue
    const coversMid = band.start <= year && year <= band.end
    // Independent Norway 1814 (single year) prefers Q20; medieval prefers Q2196956/Q20;
    // unions (Kalmar 1397–1525, Denmark-Norway 1524–1814, Sweden-Norway 1814–1905) prefer the
    // union polity when midpoint lies inside the union span.
    const isUnion = band.id === 'Q62623' || band.id === 'Q62651' || band.id === 'Q62589'
    const isIndependent1814 = from === 1814 && to === 1814
    const isEarlyVikingUnion = band.id === 'Q62651' && band.end === 1055
    let priority = 0
    if (coversMid) {
      if (year >= 1905 && band.id === 'Q20') priority = 100
      else if (isIndependent1814 && band.id === 'Q20') priority = 100
      else if (isUnion && !isEarlyVikingUnion && !isIndependent1814) priority = 90
      else if (band.id === 'Q2196956') priority = 80
      else if (band.id === 'Q20') priority = 75
      else priority = 60
    } else {
      priority = isUnion ? 40 : 30
    }
    const prev = scores.get(band.id)
    if (!prev || priority > prev.priority || (priority === prev.priority && overlap > prev.overlap)) {
      scores.set(band.id, { priority, overlap })
    }
  }
  const ordered = [...scores.entries()]
    .sort((left, right) => right[1].priority - left[1].priority || right[1].overlap - left[1].overlap)
    .map(([id]) => id)
  // Always keep Q20 as a clean fallback for Norway, and Q2196956 for medieval/modern Norway.
  if (!ordered.includes('Q20')) ordered.push('Q20')
  if (year <= 1401 && !ordered.includes('Q2196956')) ordered.push('Q2196956')
  if (year >= 1905 && !ordered.includes('Q2196956')) ordered.push('Q2196956')
  return ordered
}

const COMPASS_QUALIFIER_RE = /\b(?:north|south|east|west|northern|southern|eastern|western)\b/iu
const POLITY_FAMILY_STRIP_RE = /\b(?:the|of|in|and|old|new|ancient|medieval|modern|classical|early|middle|late|later|former|protodynastic|predynastic|dynastic|period|era|age|empire|kingdom|dynasty|khanate|khaganate|caliphate|sultanate|republic|confederation|federation|federated|centralist|constitutional|parliamentary|federal|democratic|socialist|peoples|people|united|free|sovereign|independent|monarchy|state|states|realm|great|grand|colonial|principality|duchy|county|tsardom|emirate|imamate|shogunate|bakufu|house|family|royal|imperial|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|twenty|thirtieth|thirty|upper|lower)\b/gu
// Words that should never be treated as a standalone polity family core on their own.
const GENERIC_FAMILY_CORES = new Set([
  'china', 'chinese', 'roman', 'rome', 'arab', 'islamic', 'muslim', 'christian',
  'german', 'french', 'british', 'spanish', 'turkish', 'indian', 'african', 'european',
  'asian', 'american', 'order', 'union', 'crown', 'lands', 'territory', 'province',
])
// A realm spanning > 1,500 years in Wikidata (e.g. Ancient Egypt -3999..-29, Chinese Empire -219..1912,
// Kingdom of Kush -2179..350) is treated as a multi-era umbrella rather than a single short regime.
const MEGA_UMBRELLA_SPAN_YEARS = 1500
const POLITY_HOUSE_STYLE_RE = /\b(?:dynasty|empire|kingdom|period|caliphate|sultanate|shogunate|khanate|khaganate|republic|principality|duchy|abbasids?|umayyads?|fatimids?|ayyubids?|mamluks?|safavids?|qajars?|achaemenids?|sasanians?|parthians?|ptolemaic|seleucids?|antigonids?|carolingians?|merovingians?|ottonians?|tang|song|ming|qing|han|zhou|shang|xia|qin)\b/iu

/**
 * Strips constitutional, dynastic, and period qualifiers from a realm name to yield its
 * underlying polity-family core (e.g. "Early Dynastic Period of Egypt" -> "egypt",
 * "Federated Republic of Mexico" -> "mexico", "State of the Teutonic Order" -> "teutonic order").
 * Preserves compass words (North/South/East/West) and "Holy" so split states never collide.
 */
export function polityFamilyCore(name) {
  if (typeof name !== 'string') return ''
  return foldName(name)
    .replace(POLITY_FAMILY_STRIP_RE, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

function compassDirectionOf(name) {
  if (typeof name !== 'string') return null
  const m = foldName(name).match(/\b(north|south|east|west|northern|southern|eastern|western)\b/u)
  if (!m) return null
  const word = m[1]
  if (word.startsWith('north')) return 'north'
  if (word.startsWith('south')) return 'south'
  if (word.startsWith('east')) return 'east'
  if (word.startsWith('west')) return 'west'
  return null
}

function compassCompatible(nameA, nameB) {
  const dirA = compassDirectionOf(nameA)
  const dirB = compassDirectionOf(nameB)
  return !dirA || !dirB || dirA === dirB
}

function realmSpanYears(realm) {
  if (!realm || typeof realm.start !== 'number' || typeof realm.end !== 'number') return null
  return Math.max(0, realm.end - realm.start)
}

function isMegaUmbrellaRealm(realm) {
  if (!realm) return false
  const span = realmSpanYears(realm)
  if (span !== null && span >= MEGA_UMBRELLA_SPAN_YEARS) return true
  if (typeof realm.start === 'number' && realm.start <= -500 && realm.end === undefined) return true
  return false
}

const polityFamilyIndexes = new WeakMap()

function polityFamilyIndex(pack) {
  if (polityFamilyIndexes.has(pack)) return polityFamilyIndexes.get(pack)
  const byFamilyCore = new Map()
  const byExactFold = new Map()
  const add = (map, key, id) => {
    if (!key) return
    if (!map.has(key)) map.set(key, new Set())
    map.get(key).add(id)
  }
  const knownSingleWordRealms = new Set()
  for (const realm of Object.values({ ...EXTRA_REALM_FACTS, ...(pack.realms ?? {}) })) {
    if (!realm?.label) continue
    const folded = foldName(realm.label)
    if (folded.length >= 4 && !folded.includes(' ') && !GENERIC_FAMILY_CORES.has(folded)) {
      knownSingleWordRealms.add(folded)
    }
  }
  for (const [id, realm] of Object.entries({ ...EXTRA_REALM_FACTS, ...(pack.realms ?? {}) })) {
    if (!realm?.label) continue
    const allNames = [realm.label, ...(realm.names ?? [])]
    for (const rawName of allNames) {
      const folded = foldName(rawName)
      if (folded.length >= 3) add(byExactFold, folded, id)
    }
    const core = polityFamilyCore(realm.label)
    if (core.length >= 4 && !GENERIC_FAMILY_CORES.has(core)) {
      add(byFamilyCore, core, id)
    }
    // Also index alias-derived cores when the alias clearly names a historical polity or
    // "<Period> <Country>" phase (e.g. "Shogunate of Japan" -> "japan", "Kamakura Japan" -> "japan").
    for (const alias of realm.names ?? []) {
      const aliasCore = polityFamilyCore(alias)
      if (aliasCore.length >= 4 && !GENERIC_FAMILY_CORES.has(aliasCore) && !aliasCore.includes(' ')) {
        add(byFamilyCore, aliasCore, id)
      } else if (aliasCore.includes(' ') && !compassDirectionOf(alias)) {
        const tail = aliasCore.split(' ').at(-1)
        if (tail && knownSingleWordRealms.has(tail)) add(byFamilyCore, tail, id)
      }
    }
  }
  const index = { byFamilyCore, byExactFold }
  polityFamilyIndexes.set(pack, index)
  return index
}

function realmOverlapsWindow(realm, from, to, margin = 35) {
  if (!realm) return false
  const hasStart = typeof realm.start === 'number'
  const hasEnd = typeof realm.end === 'number'
  if (!hasStart && !hasEnd) return true
  const start = hasStart ? realm.start : -Infinity
  const end = hasEnd ? realm.end : Infinity
  return start <= to + margin && end >= from - margin
}

// Resolves a ruler's P53 houses/dynasties to matching realm QIDs in `pack.realms`
// (e.g. "Twenty-sixth Dynasty of Egypt" -> Q662410, "Achaemenid dynasty" -> Q389688,
// "Ptolemaic dynasty" -> Q2320005), without matching generic European noble houses like
// "House of Bourbon" onto unrelated states.
function houseMatchedRealmIds(pack, personId, from, to, allowedOfficeRealms = null) {
  const person = pack.people?.[personId]
  if (!person?.houses?.length) return new Set()
  const { byExactFold, byFamilyCore } = polityFamilyIndex(pack)
  const matched = new Set()
  for (const houseId of person.houses) {
    const rawLabel = pack.houses?.[houseId]?.label ?? ''
    const normLabel = normalizeHouseLabel(rawLabel)
    const isNobleHouse = /^House of\b/iu.test(rawLabel) || /^House of\b/iu.test(normLabel)
    let directOrExact = false
    // 1. Direct QID match (e.g. Egyptian dynasties where house QID === realm QID).
    const directRealm = realmRecordOf(pack, houseId)
    if (directRealm && (!isNobleHouse || allowedOfficeRealms?.has(houseId)) && realmOverlapsWindow(directRealm, from, to, 60)) {
      matched.add(houseId)
      directOrExact = true
    }
    // 2. Exact folded label match (e.g. "Twenty-sixth Dynasty of Egypt", "Old Babylonian Empire").
    for (const label of [rawLabel, normLabel]) {
      const folded = foldName(label)
      if (folded.length < 4) continue
      for (const candidateId of byExactFold.get(folded) ?? []) {
        const rec = realmRecordOf(pack, candidateId)
        if (!rec || !realmOverlapsWindow(rec, from, to, 60)) continue
        if (isNobleHouse && !allowedOfficeRealms?.has(candidateId)) continue
        matched.add(candidateId)
        directOrExact = true
      }
    }
    // 3. Dynasty-style family core match ONLY when no direct QID or exact label matched
    //    (e.g. "Achaemenid dynasty" -> Achaemenid Empire, "Ptolemaic dynasty" -> Ptolemaic Kingdom),
    //    so a specific dynasty like "Twenty-sixth Dynasty of Egypt" never floods in sibling dynasties.
    if (!directOrExact && !isNobleHouse && POLITY_HOUSE_STYLE_RE.test(rawLabel)) {
      const core = polityFamilyCore(rawLabel)
      if (core.length >= 4 && !GENERIC_FAMILY_CORES.has(core)) {
        for (const candidateId of byFamilyCore.get(core) ?? []) {
          const rec = realmRecordOf(pack, candidateId)
          if (!rec || !realmOverlapsWindow(rec, from, to, 60)) continue
          if (compassCompatible(rawLabel, rec.label)) matched.add(candidateId)
        }
      }
    }
  }
  return matched
}

function buildPersonRealmFallbackNames(pack, realmIds, primaryName, officeLabel, extraNames = []) {
  const names = []
  const seen = new Set()
  const add = (value) => {
    const trimmed = typeof value === 'string' ? value.trim() : ''
    if (trimmed.length < 3) return
    const folded = foldName(trimmed)
    if (!folded || seen.has(folded)) return
    seen.add(folded)
    names.push(trimmed)
  }
  add(primaryName)
  // Put concise polity-family core terms right after primaryName (e.g. "Teutonic Order",
  // "Japan", "Egypt", "Mexico", "Wallachia") so name-fallback discovers Cliopatria period/order
  // polygons immediately without scanning long secondary label lists first.
  const addCore = (raw) => {
    const core = polityFamilyCore(raw)
    if (!core || core.length < 4 || GENERIC_FAMILY_CORES.has(core)) return
    if (compassDirectionOf(core)) return
    const titled = core.replace(/\b\p{L}/gu, (ch) => ch.toLocaleUpperCase('en-US'))
    add(titled)
  }
  addCore(primaryName)
  const ofMatch = typeof officeLabel === 'string' ? officeLabel.match(/\bof\s+(?:the\s+)?(.+)$/iu) : null
  if (ofMatch) {
    add(ofMatch[1])
    addCore(ofMatch[1])
  }
  for (const name of extraNames) add(name)
  for (const id of realmIds.slice(0, 6)) {
    const record = realmRecordOf(pack, id)
    if (!record) continue
    add(record.label)
    if (record.label) addCore(record.label)
  }
  return names.slice(0, 10)
}

/**
 * Computes a comfortable regional bounding box `[west, south, east, north]` from biographical
 * place coordinates (`pack.places`), preferring the ruler's own birthplace/deathplace and
 * falling back to the median geographic cluster of all holders on the same office track.
 * Returns null only when neither the ruler nor any holder on the track has place coordinates.
 */
const officePlaceClusterCache = new WeakMap()

function padPointBox(west, south, east, north, lonPad = 5.5, latPad = 3.8) {
  return [
    Math.max(-180, west - lonPad),
    Math.max(-85, south - latPad),
    Math.min(180, east + lonPad),
    Math.min(85, north + latPad),
  ]
}

export function officePlaceBounds(pack, officeId, personId = '') {
  if (!pack) return null
  const ownPoints = []
  if (personId && Object.hasOwn(pack.people ?? {}, personId)) {
    const person = pack.people[personId]
    const bp = resolvePlace(pack, person.birthplace)
    const dp = resolvePlace(pack, person.deathplace)
    if (bp?.point) ownPoints.push(bp.point)
    if (dp?.point) ownPoints.push(dp.point)
  }
  if (ownPoints.length === 1) {
    const [lon, lat] = ownPoints[0]
    return padPointBox(lon, lat, lon, lat)
  }
  if (ownPoints.length >= 2) {
    const [lon0, lat0] = ownPoints[0]
    const [lon1, lat1] = ownPoints[1]
    if (Math.abs(lon0 - lon1) <= 20 && Math.abs(lat0 - lat1) <= 14) {
      return padPointBox(Math.min(lon0, lon1), Math.min(lat0, lat1), Math.max(lon0, lon1), Math.max(lat0, lat1))
    }
    return padPointBox(lon0, lat0, lon0, lat0)
  }

  const canonicalId = officeId ? resolveCanonicalOfficeId(pack, officeId) : null
  if (!canonicalId) return null
  let cache = officePlaceClusterCache.get(pack)
  if (!cache) {
    cache = new Map()
    officePlaceClusterCache.set(pack, cache)
  }
  if (cache.has(canonicalId)) return cache.get(canonicalId)

  const resolved = resolveTrack(pack, canonicalId)
  if (!resolved) {
    cache.set(canonicalId, null)
    return null
  }
  const points = []
  const seenPeople = new Set()
  for (const tenure of [...resolved.dated, ...resolved.undated]) {
    if (seenPeople.has(tenure.person)) continue
    seenPeople.add(tenure.person)
    const person = pack.people?.[tenure.person]
    if (!person) continue
    const bp = resolvePlace(pack, person.birthplace)
    const dp = resolvePlace(pack, person.deathplace)
    if (bp?.point) points.push(bp.point)
    if (dp?.point) points.push(dp.point)
  }
  if (points.length === 0) {
    cache.set(canonicalId, null)
    return null
  }
  const sortedLons = points.map(([lon]) => lon).sort((a, b) => a - b)
  const sortedLats = points.map(([, lat]) => lat).sort((a, b) => a - b)
  const medLon = sortedLons[Math.floor(sortedLons.length / 2)]
  const medLat = sortedLats[Math.floor(sortedLats.length / 2)]
  const inliers = points.filter(([lon, lat]) => Math.abs(lon - medLon) <= 10 && Math.abs(lat - medLat) <= 8)
  const cluster = inliers.length > 0 ? inliers : [[medLon, medLat]]
  let west = Infinity
  let east = -Infinity
  let south = Infinity
  let north = -Infinity
  for (const [lon, lat] of cluster) {
    if (lon < west) west = lon
    if (lon > east) east = lon
    if (lat < south) south = lat
    if (lat > north) north = lat
  }
  // Clamp cluster span before padding so large-empire office place clouds stay regional.
  if (east - west > 16) {
    west = medLon - 8
    east = medLon + 8
  }
  if (north - south > 12) {
    south = medLat - 6
    north = medLat + 6
  }
  const result = padPointBox(west, south, east, north)
  cache.set(canonicalId, result)
  return result
}

/**
 * Finds the nearest dated holder on `officeId` whose reign overlaps `nearestSnapshot`'s mapped
 * years (`[startYear, endYear]`), giving readers a one-click jump from a pre-border or unmapped
 * ruler (e.g. Iry-Hor at 3200 BCE) to the earliest mapped ruler on that lineage (e.g. Merneith).
 */
export function findNearestMappedRuler(pack, officeId, personId, nearestSnapshot) {
  if (!pack || !officeId || !nearestSnapshot) return null
  const resolved = resolveTrack(pack, officeId)
  if (!resolved || resolved.dated.length === 0) return null
  const { startYear: snapStart, endYear: snapEnd, direction } = nearestSnapshot
  if (!Number.isSafeInteger(snapStart) || !Number.isSafeInteger(snapEnd)) return null

  const overlapsSnapshot = (tenure) => {
    const tStart = startYear(tenure)
    if (tStart === null) return false
    const tEnd = tenure.end?.year ?? tStart
    return tStart <= snapEnd && tEnd >= snapStart
  }

  if (direction === 'before') {
    for (let index = resolved.dated.length - 1; index >= 0; index -= 1) {
      const tenure = resolved.dated[index]
      if (tenure.person === personId) continue
      if (overlapsSnapshot(tenure)) return neighborFromTenure(pack, tenure)
    }
    for (let index = resolved.dated.length - 1; index >= 0; index -= 1) {
      const tenure = resolved.dated[index]
      if (tenure.person === personId) continue
      const tStart = startYear(tenure)
      if (tStart !== null && tStart <= snapEnd) return neighborFromTenure(pack, tenure)
    }
    return null
  }

  for (let index = 0; index < resolved.dated.length; index += 1) {
    const tenure = resolved.dated[index]
    if (tenure.person === personId) continue
    if (overlapsSnapshot(tenure)) return neighborFromTenure(pack, tenure)
  }
  for (let index = 0; index < resolved.dated.length; index += 1) {
    const tenure = resolved.dated[index]
    if (tenure.person === personId) continue
    const tEnd = tenure.end?.year ?? startYear(tenure)
    if (tEnd !== null && tEnd >= snapStart) return neighborFromTenure(pack, tenure)
  }
  return null
}

/**
 * Full realm-resolution query for Reign Mode and `/api/lineage/on-map`, including track-wide
 * fallback QIDs, safe polity-family cores, and name-fallback candidates.
 */
export function personRealmQuery(pack, personId, officeId = '') {
  if (!Object.hasOwn(pack.people ?? {}, personId)) return null
  const resolvedOffice = officeId ? resolveTrack(pack, officeId) : null
  const trackTenures = resolvedOffice ? resolvedOffice.dated.filter((tenure) => tenure.person === personId) : []
  const own = pack.tenures.filter((tenure) => tenure.person === personId && startYear(tenure) !== null)
  const tenures = trackTenures.length > 0
    ? trackTenures
    : own.some((tenure) => tenure.office === officeId)
      ? own.filter((tenure) => tenure.office === officeId)
      : own
  if (tenures.length === 0) return null

  const starts = tenures.map(startYear)
  const from = minNumber(starts)
  const to = maxBy(tenures, (tenure) => tenure.end?.year ?? startYear(tenure), maxNumber(starts))
  // Pick the midpoint of the longest dated tenure (or unified stitched reign) so the jump lands
  // inside an actual reign rather than at an edge or a gap between offices.
  const primary = tenures.reduce((best, candidate) => {
    const span = (tenure) => (tenure.end?.year ?? startYear(tenure)) - startYear(tenure)
    return span(candidate) > span(best) ? candidate : best
  }, tenures[0])
  const primaryStart = startYear(primary)
  const primaryEnd = primary.end?.year ?? primaryStart
  const year = Math.round((primaryStart + primaryEnd) / 2)

  // Dedicated era-matching realm priority for Norway's continuous 1,150-year crown.
  const isNorwayTrack = resolvedOffice?.id === NORWAY_OFFICE_ID
    || (!resolvedOffice && tenures.every((tenure) => canonicalBaseOffice(pack, tenure.office) === NORWAY_OFFICE_ID))
  if (isNorwayTrack) {
    const realmIds = norwayRealmIdsForSpan(from, to, year)
    const realmLabel = realmIds.map((id) => pack.realms?.[id]?.label).find(Boolean) ?? pack.offices[NORWAY_OFFICE_ID]?.label ?? 'Norway'
    return {
      realm: realmLabel,
      wikidataIds: realmIds,
      trackWikidataIds: [...new Set([...realmIds, 'Q2196956', 'Q20', 'Q62623', 'Q62651', 'Q62589'])],
      fallbackNames: buildPersonRealmFallbackNames(pack, realmIds, realmLabel, pack.offices[NORWAY_OFFICE_ID]?.label),
      familyCores: ['norway'],
      year,
      from,
      to,
    }
  }

  const rawRealmIds = resolvedOffice
    ? [...new Set(resolvedOffice.realms)]
    : [...new Set(tenures.flatMap((tenure) => Object.keys(effectiveRealmsOf(pack, tenure.office))))]
  const rawRealmSet = new Set(rawRealmIds)
  const isCuratedTrack = Boolean(resolvedOffice && trackRegistry(pack).tracksById.get(resolvedOffice.id)?.curated)
  const isReviewedExtraOffice = Boolean(resolvedOffice && EXTRA_OFFICE_REALMS.has(resolvedOffice.id))
  const officeLabel = resolvedOffice?.label ?? pack.offices[tenures[0].office]?.label ?? ''

  // Detect a single dominant polity family core on multi-realm offices (e.g. "egypt" on Pharaoh
  // accounts for 20/22 realms) vs divided-era multi-dynasty umbrella offices (e.g. Emperor of China,
  // shah, King of Kings where rival dynasties coexist with distinct names).
  const coreCounts = new Map()
  for (const rid of rawRealmIds) {
    const rec = realmRecordOf(pack, rid)
    const core = rec?.label ? polityFamilyCore(rec.label) : ''
    if (core.length >= 4 && !GENERIC_FAMILY_CORES.has(core) && !compassDirectionOf(core)) {
      coreCounts.set(core, (coreCounts.get(core) ?? 0) + 1)
    }
  }
  let dominantCore = null
  if (rawRealmIds.length >= 3 && coreCounts.size > 0) {
    const [topCore, topCount] = [...coreCounts.entries()].sort((a, b) => b[1] - a[1])[0]
    if (topCount >= 2 && topCount / rawRealmIds.length >= 0.4) {
      dominantCore = topCore
    }
  }

  const citizenOfList = (pack.people[personId]?.citizenOf ?? []).filter((rid) => Boolean(realmRecordOf(pack, rid)))
  const citizenOf = new Set(citizenOfList)
  const overlappingCitizens = citizenOfList.filter((rid) => realmOverlapsWindow(realmRecordOf(pack, rid), from, to, 35))
  const specificCitizens = overlappingCitizens.filter((rid) => !isMegaUmbrellaRealm(realmRecordOf(pack, rid)))
  const houseRealms = houseMatchedRealmIds(pack, personId, from, to, rawRealmSet)

  // Realms belonging exclusively to OTHER concurrent sovereign offices held by this person,
  // so citizenOf expansion never pulls in e.g. Holy Roman Empire while exploring Charles V as Spain.
  const otherConcurrentRealmIds = new Set()
  const primaryTrackId = resolvedOffice?.id ?? null
  for (const tenure of own) {
    const otherTrackId = resolveTrackIdForTenure(pack, tenure)
    if (!otherTrackId || otherTrackId === primaryTrackId) continue
    if (isSubordinateOffice(pack.offices?.[otherTrackId])) continue
    const otherTrack = resolveTrack(pack, otherTrackId)
    for (const rid of otherTrack?.realms ?? []) {
      if (!rawRealmSet.has(rid)) otherConcurrentRealmIds.add(rid)
    }
  }

  const isUmbrella = Boolean(resolvedOffice && rawRealmIds.length >= 3 && isUmbrellaOffice(pack, resolvedOffice.id))
  const { byFamilyCore, byExactFold } = polityFamilyIndex(pack)

  // Collect allowed family cores for safe name-fallback confirmation in LineageService.
  const familyCores = new Set()
  const registerCore = (label) => {
    const core = polityFamilyCore(label)
    if (core.length >= 4 && !GENERIC_FAMILY_CORES.has(core) && !compassDirectionOf(core)) {
      familyCores.add(core)
    }
  }

  let candidateIds = []
  let trackFallbackIds = [...rawRealmIds]

  // Case A: Divided-era umbrella office without a single dominant country core (e.g. Emperor of China,
  // Chinese king, shah, King of Kings) when this ruler's own citizenship or dynasty identifies their
  // specific state. Scope strictly to their state + its phases so rival states (e.g. Eastern Wu for
  // Cao Pi of Cao Wei, Former Zhao for Eastern Jin, Great Yuan for Han) never hijack the ruler!
  const specificAnchors = [...new Set([...houseRealms, ...specificCitizens])]
  // Track realms explicitly expanded from the office/polity family (as distinct from foreign
  // personal citizenship like a Polish-born Pope or an HRE-born Teutonic Grand Master).
  const familyExpandedSet = new Set()
  if (isUmbrella && !dominantCore && specificAnchors.length > 0) {
    const scoped = new Set()
    for (const anchorId of specificAnchors) {
      scoped.add(anchorId)
      familyExpandedSet.add(anchorId)
      const anchorRec = realmRecordOf(pack, anchorId)
      if (anchorRec?.label) registerCore(anchorRec.label)
      for (const phaseId of realmPhases(pack, anchorId)) {
        const phaseRec = realmRecordOf(pack, phaseId)
        if (phaseRec && realmOverlapsWindow(phaseRec, from, to, 60)) {
          scoped.add(phaseId)
          familyExpandedSet.add(phaseId)
        }
      }
      if (anchorRec?.label) {
        const folded = foldName(anchorRec.label)
        for (const exactId of byExactFold.get(folded) ?? []) {
          const rec = realmRecordOf(pack, exactId)
          if (rec && realmOverlapsWindow(rec, from, to, 60)) {
            scoped.add(exactId)
            familyExpandedSet.add(exactId)
          }
        }
        const core = polityFamilyCore(anchorRec.label)
        if (core.length >= 4 && !GENERIC_FAMILY_CORES.has(core)) {
          for (const famId of byFamilyCore.get(core) ?? []) {
            const rec = realmRecordOf(pack, famId)
            if (rec && realmOverlapsWindow(rec, from, to, 60) && compassCompatible(anchorRec.label, rec.label)) {
              scoped.add(famId)
              familyExpandedSet.add(famId)
            }
          }
        }
      }
    }
    candidateIds = [...scoped]
    trackFallbackIds = [...scoped]
  } else {
    // Case B: Single-polity-family / continuous crown / regional office.
    // 1. Start with office realms, excluding unrelated foreign non-core realms (e.g. Kingdom of Kush
    //    on Pharaoh) unless this ruler's own citizenship or houses reference that non-core realm.
    const candidateSet = new Set()
    const rulerExplicitNonCore = new Set([...citizenOf, ...houseRealms])
    const rulerHouseCores = new Set(
      (pack.people[personId]?.houses ?? [])
        .map((hid) => polityFamilyCore(pack.houses?.[hid]?.label ?? ''))
        .filter((core) => core.length >= 4),
    )
    const isKushitePharaoh = resolvedOffice?.id === 'Q37110' && (
      citizenOf.has('Q241790')
      || citizenOf.has('Q737648')
      || houseRealms.has('Q241790')
      || houseRealms.has('Q737648')
      || rulerHouseCores.has('kush')
    )
    for (const rid of rawRealmIds) {
      const rec = realmRecordOf(pack, rid)
      if (dominantCore && !isCuratedTrack && !isReviewedExtraOffice && rec?.label) {
        const core = polityFamilyCore(rec.label)
        const isForeignToDominant = core && core !== dominantCore && !core.includes(dominantCore) && !dominantCore.includes(core)
        if (isForeignToDominant && !rulerExplicitNonCore.has(rid) && !rulerHouseCores.has(core) && !(rid === 'Q241790' && isKushitePharaoh)) {
          continue
        }
      }
      candidateSet.add(rid)
      familyExpandedSet.add(rid)
      if (rec?.label) registerCore(rec.label)
    }

    // 2. Expand to same-name and same-polity-family realms in `pack.realms` that are temporally
    //    compatible with [from, to] (e.g. Early Dynastic Period of Egypt Q187979 for Pharaoh,
    //    Kamakura/Ashikaga shogunates for Japan/Shogun, First/Centralist Mexican Republics for Mexico,
    //    Wallachia Q171393 for Lord of Wallachia, United Kingdom of Israel Q3185305 for King of Israel,
    //    First Empire of Haiti Q2006756 for Haiti, Republic of China Q13426199 for Taiwan/ROC).
    const seedRealms = [...candidateSet]
    const officeTail = typeof officeLabel === 'string'
      ? (officeLabel.match(/\bof\s+(?:the\s+)?(.+)$/iu)?.[1]?.trim() ?? '')
      : ''
    if (officeTail.length >= 4) {
      const foldedTail = foldName(officeTail)
      for (const exactId of byExactFold.get(foldedTail) ?? []) {
        const rec = realmRecordOf(pack, exactId)
        if (rec && realmOverlapsWindow(rec, from, to, 60)) {
          candidateSet.add(exactId)
          familyExpandedSet.add(exactId)
        }
      }
    }
    for (const seedId of seedRealms) {
      const seedRec = realmRecordOf(pack, seedId)
      if (!seedRec?.label) continue
      const seedNames = [seedRec.label, ...(seedRec.names ?? [])]
      for (const seedName of seedNames) {
        const folded = foldName(seedName)
        if (folded.length < 4) continue
        for (const exactId of byExactFold.get(folded) ?? []) {
          const rec = realmRecordOf(pack, exactId)
          if (!rec || !realmOverlapsWindow(rec, from, to, 60) || !compassCompatible(seedRec.label, rec.label)) continue
          if (dominantCore) {
            const candCore = polityFamilyCore(rec.label)
            if (candCore && candCore !== dominantCore && !candCore.includes(dominantCore) && !dominantCore.includes(candCore)) continue
          }
          candidateSet.add(exactId)
          familyExpandedSet.add(exactId)
        }
      }
      const seedCore = polityFamilyCore(seedRec.label)
      const coresToExpand = new Set()
      if (dominantCore) {
        coresToExpand.add(dominantCore)
      } else {
        if (seedCore.length >= 4 && !GENERIC_FAMILY_CORES.has(seedCore)) coresToExpand.add(seedCore)
        for (const alias of seedRec.names ?? []) {
          const aliasCore = polityFamilyCore(alias)
          if (aliasCore.length >= 4 && !GENERIC_FAMILY_CORES.has(aliasCore) && !aliasCore.includes(' ')) {
            coresToExpand.add(aliasCore)
          }
        }
      }
      for (const core of coresToExpand) {
        if (!compassDirectionOf(core)) familyCores.add(core)
        for (const famId of byFamilyCore.get(core) ?? []) {
          const rec = realmRecordOf(pack, famId)
          if (!rec || !realmOverlapsWindow(rec, from, to, 60)) continue
          if (!compassCompatible(seedRec.label, rec.label)) continue
          if (dominantCore) {
            const candCore = polityFamilyCore(rec.label)
            if (candCore && candCore !== dominantCore && !candCore.includes(dominantCore) && !dominantCore.includes(candCore)) continue
          }
          candidateSet.add(famId)
          familyExpandedSet.add(famId)
        }
      }
    }

    // 3. Add ruler's own house-matched realms (e.g. Achaemenid Empire for Cambyses II/Darius I on Pharaoh)
    //    and temporally overlapping specific citizenOf realms (e.g. Republic of China Q13426199 for
    //    President of the ROC, Eastern Roman Empire Q12544 for Theodosius II, Ostrogothic Kingdom Q583038
    //    for Theodoric, Francia Q146246 for Charlemagne). House-matched dynasties always stay eligible
    //    on non-curated umbrella/multi-dynasty offices (e.g. Persian/Macedonian pharaohs).
    for (const rid of houseRealms) {
      if (!otherConcurrentRealmIds.has(rid) || !isCuratedTrack) {
        candidateSet.add(rid)
        const rec = realmRecordOf(pack, rid)
        if (rec?.label) registerCore(rec.label)
      }
    }
    for (const rid of specificCitizens) {
      if (!otherConcurrentRealmIds.has(rid)) {
        candidateSet.add(rid)
      }
    }

    candidateIds = [...candidateSet]
    const trackSet = new Set(familyExpandedSet)
    for (const core of familyCores) {
      for (const famId of byFamilyCore.get(core) ?? []) {
        const rec = realmRecordOf(pack, famId)
        if (rec && (!dominantCore || polityFamilyCore(rec.label) === dominantCore)) {
          trackSet.add(famId)
        }
      }
    }
    trackFallbackIds = [...trackSet]
  }

  const scoreRealm = (realmId) => {
    const realm = realmRecordOf(pack, realmId)
    const inOffice = rawRealmSet.has(realmId)
    const inFamily = familyExpandedSet.has(realmId)
    const isHouse = houseRealms.has(realmId)
    const isCitizen = citizenOf.has(realmId)
    const isMega = isMegaUmbrellaRealm(realm)
    const hasDates = Boolean(realm && (realm.start !== undefined || realm.end !== undefined))
    const overlap = realm ? Math.min(realm.end ?? Infinity, to) - Math.max(realm.start ?? -Infinity, from) : -Infinity
    const overlapsTenure = Boolean(realm) && overlap >= 0
    const span = realmSpanYears(realm) ?? Number.POSITIVE_INFINITY
    const spanishBoost = resolvedOffice?.id === 'Q3847454' && realmId === 'Q766543' && year >= 1479 && year <= 1700 ? 2 : 0
    const frenchRepublicBoost = resolvedOffice?.id === 'Q191954'
      && (realmId === 'Q58326' || realmId === 'Q70802' || realmId === 'Q69829' || realmId === 'Q200686')
      && overlapsTenure
      ? 2
      : 0

    let tier = 0
    if (isHouse && overlapsTenure && hasDates) tier = 8
    else if (isHouse && overlapsTenure) tier = 7
    else if (inOffice && isCitizen && !isMega && overlapsTenure && hasDates) tier = 7
    else if (inOffice && !isMega && overlapsTenure && hasDates) tier = 6
    else if (inFamily && isCitizen && !isMega && overlapsTenure && hasDates) tier = 6
    else if (inFamily && !isMega && overlapsTenure && hasDates) tier = 5
    else if (inOffice && !hasDates) tier = 4
    else if (inFamily && !hasDates) tier = 4
    else if (isCitizen && !isMega && overlapsTenure && hasDates) tier = 3
    else if (isCitizen && !isMega && !hasDates) tier = 3
    else if (inFamily && overlapsTenure) tier = 2
    else if (isCitizen && overlapsTenure) tier = 2
    else if (inOffice) tier = 1
    else tier = 0

    return {
      tier: tier + spanishBoost + frenchRepublicBoost,
      overlap: Number.isFinite(overlap) ? overlap : -1,
      span,
      inOffice,
    }
  }

  const realmIds = candidateIds
    .map((id, index) => ({ id, index, ...scoreRealm(id) }))
    .sort((left, right) => (
      right.tier - left.tier
      || right.overlap - left.overlap
      || left.span - right.span
      || Number(right.inOffice) - Number(left.inOffice)
      || left.index - right.index
    ))
    .map(({ id }) => id)

  const displayRealm = (() => {
    const first = realmIds[0] ? realmRecordOf(pack, realmIds[0]) : null
    if (first && (houseRealms.has(realmIds[0]) || (citizenOf.has(realmIds[0]) && realmOverlapsWindow(first, from, to, 35)) || (realmOverlapsWindow(first, from, to, 0) && (first.start !== undefined || first.end !== undefined)))) {
      return first.label
    }
    const citizenUmbrella = citizenOfList.find((rid) => rawRealmSet.has(rid) && realmRecordOf(pack, rid)?.label)
    if (citizenUmbrella) return realmRecordOf(pack, citizenUmbrella).label
    return realmIds.map((id) => realmRecordOf(pack, id)?.label).find(Boolean) ?? officeLabel ?? 'Realm'
  })()

  const houseLabels = (pack.people[personId]?.houses ?? [])
    .map((hid) => pack.houses?.[hid]?.label)
    .filter((label) => typeof label === 'string' && !/^House of\b/iu.test(label))
  const fallbackNames = buildPersonRealmFallbackNames(pack, realmIds, displayRealm, officeLabel, houseLabels)

  return {
    realm: displayRealm,
    wikidataIds: realmIds,
    trackWikidataIds: trackFallbackIds,
    fallbackNames,
    familyCores: [...familyCores],
    year,
    from,
    to,
  }
}

/**
 * The realms a person ruled and the years they did, for finding them on the map: their tenures in
 * the office (or stitched crown track) asked for, or all of them. Null without a dated tenure.
 * Realms are ranked by house/dynasty specificity, polity-family era continuity, Norway's era
 * bands, and the ruler's recorded polity (`citizenOf`), never alphabetically.
 */
export function personRealms(pack, personId, officeId = '') {
  const full = personRealmQuery(pack, personId, officeId)
  if (!full) return null
  return {
    realm: full.realm,
    wikidataIds: full.wikidataIds,
    year: full.year,
    from: full.from,
    to: full.to,
  }
}

/** Offices by name, the longest lines first: what the Lineage home lists and filters. */
export function findOffices(pack, query = '', limit = 60) {
  const wanted = query.trim().toLocaleLowerCase('en-US')
  const { officeToTrack } = trackRegistry(pack)
  const listed = new Map()

  for (const [id, office] of Object.entries(pack.offices ?? {})) {
    if (isSubordinateOffice(office)) continue
    const base = canonicalBaseOffice(pack, id)
    if (base !== id) continue // merged via SAME_OFFICE
    const canonicalId = officeToTrack.get(base) ?? base
    if (listed.has(canonicalId)) continue
    const resolved = resolveTrack(pack, canonicalId)
    if (!resolved) continue

    // Match query against the canonical track label OR any stitched component office label.
    const matchLabels = [resolved.label, ...(resolved.stitchedOffices?.map((item) => item.label) ?? [])]
    if (wanted && !matchLabels.some((label) => label.toLocaleLowerCase('en-US').includes(wanted))) continue

    listed.set(canonicalId, {
      id: resolved.id,
      label: resolved.label,
      holders: resolved.total,
      realms: resolved.realms,
    })
  }

  return [...listed.values()]
    .sort((left, right) => right.holders - left.holders || left.label.localeCompare(right.label))
    .slice(0, limit)
}

const searchable = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US')
const peopleIndexes = new WeakMap()

// Every person's name folded for matching, with how many offices they held, built once per pack.
function peopleIndex(pack) {
  if (peopleIndexes.has(pack)) return peopleIndexes.get(pack)
  const held = new Map()
  for (const tenure of pack.tenures) held.set(tenure.person, (held.get(tenure.person) ?? 0) + 1)
  const index = Object.entries(pack.people).map(([id, person]) => ({
    id,
    name: searchable(person.label),
    searchNames: [searchable(person.label), ...(person.aliases ?? []).map(searchable)],
    held: held.get(id) ?? 0,
  }))
  peopleIndexes.set(pack, index)
  return index
}

/**
 * People by name, for search: the name as typed first, then those that begin with it, then those
 * that hold it inside a longer name, and within each rulers before people who only appear in a
 * family. Every typed word must be in the name. Each comes with their first offices.
 */
export function findPeople(pack, query = '', limit = 8) {
  const wanted = searchable(query).trim()
  if (wanted.length < 2) return []
  const words = wanted.split(/\s+/u)
  const counts = new Map()
  for (const tenure of pack.tenures) counts.set(tenure.office, (counts.get(tenure.office) ?? 0) + 1)
  const rank = (name) => (name === wanted ? 0 : name.startsWith(wanted) ? 1 : name.includes(` ${wanted}`) ? 2 : 3)
  return peopleIndex(pack)
    .filter((entry) => entry.searchNames.some((candidate) => words.every((word) => candidate.includes(word))))
    .map((entry) => {
      const matching = entry.searchNames.filter((candidate) => words.every((word) => candidate.includes(word)))
      return { ...entry, rank: minBy(matching, rank) }
    })
    .sort((left, right) => left.rank - right.rank || Number(right.held > 0) - Number(left.held > 0) || right.held - left.held || left.name.length - right.name.length || left.id.localeCompare(right.id))
    .slice(0, limit)
    .map(({ id }) => {
      const person = pack.people[id]
      return {
        id,
        label: person.label,
        ...(person.born ? { born: person.born } : {}),
        ...(person.died ? { died: person.died } : {}),
        offices: pack.tenures.filter((tenure) => tenure.person === id)
          .sort((left, right) => Number(isSubordinateOffice(pack.offices[left.office])) - Number(isSubordinateOffice(pack.offices[right.office])) || (counts.get(right.office) ?? 0) - (counts.get(left.office) ?? 0))
          .slice(0, 2).map((tenure) => ({
            id: tenure.office,
            label: pack.offices[tenure.office]?.label ?? 'Office',
            ...(tenure.start ? { start: tenure.start } : {}),
            ...(tenure.end ? { end: tenure.end } : {}),
          })),
      }
    })
}

// The years a tenure certainly covers, for saying who held an office. Unlike `reach`, nothing is
// stretched: an open term ends when the next holder starts or the holder dies, whichever is first,
// and only a holder with neither runs on. A tenure with an end and no start covers that year alone.
function heldYears(pack, tenures, index) {
  const tenure = tenures[index]
  const start = tenure.start?.year ?? tenure.end?.year ?? null
  if (start === null) return null
  if (tenure.end) return { start, end: tenure.end.year }
  const next = tenures.slice(index + 1).find((other) => other.person !== tenure.person && startYear(other) > start)
  const died = pack.people[tenure.person].died?.year
  const end = Math.min(startYear(next ?? {}) ?? Infinity, died ?? Infinity)
  return { start, end: Number.isFinite(end) ? end : start + LONGEST_OPEN_TERM }
}

// One line per person: two terms touching the same year read as one time in office.
function joinedRulers(pack, held) {
  const byPerson = new Map()
  for (const tenure of held) {
    const earlier = byPerson.get(tenure.person)
    byPerson.set(tenure.person, earlier ? { ...earlier, end: tenure.end } : holderRecord(pack, tenure))
    if (earlier && !tenure.end) delete byPerson.get(tenure.person).end
  }
  return [...byPerson.values()]
}

// The words that say what kind of realm a name is, leaving the part that says which one.
const REALM_KIND_WORDS = /\b(?:the|of|old|new|empire|kingdom|dynasty|khanate|khaganate|caliphate|sultanate|republic|confederation|monarchy|state|states|realm|great|colonial|principality|duchy|grand|county|tsardom|emirate|imamate|shogunate|first|second|third|fourth|fifth|western|eastern|northern|southern|north|south|east|west|later|early|former|upper|lower|house|family|royal|democratic|socialist|peoples|people|federal)\b/gu
const RULER_TITLE = /\b(?:kings?|queens?|monarchs?|emperors?|empress(?:es)?|tsars?|tsarinas?|sultans?|khans?|khagans?|qaghans?|chanyus?|ilkhans?|caliphs?|shahs?|shahanshahs?|emirs?|amirs?|imams?|princes?|dukes?|archdukes?|counts?|margraves?|doges?|presidents?|consuls?|pharaohs?|tlatoani|incas?|suffetes?|shophets?|khedives?|lugals?|ensis?|mukarribs?|rulers?|head of state|lords?|rajas?|rajahs?|maharajas?|chhatrapatis?|nizams?|nawabs?|negus|mansa|oba|kabaka|shoguns?|chairm[ae]n|sovereigns?)\b/u
// Words a title can carry before a realm's name and still mean that realm: Monarch of Great Britain.
const TITLE_FILLER_WORDS = /\b(?:great|republic|kingdom|empire|federated|states|state)\b/gu
// The rank a realm's own name asks of its ruler: a kingdom has no president, a duchy no king, and
// the Imamate of Oman no sultan.
const RANK_OF_REALM = [
  [/\bcounty\b/u, /\bcounts?\b/u],
  [/\bduchy\b/u, /\bdukes?\b/u],
  [/\bprincipality\b/u, /\bprinces?\b/u],
  [/\bimamate\b/u, /\bimams?\b/u],
  [/\bcaliphate\b/u, /\bcaliphs?\b/u],
  [/\bsultanate\b/u, /\bsultans?\b/u],
  [/\bemirate\b/u, /\bemirs?\b/u],
  [/\b(?:khanate|khaganate)\b/u, /\b(?:khans?|khagans?|ilkhans?)\b/u],
  [/\bkingdom\b/u, /\b(?:kings?|queens?|monarchs?|pharaohs?)\b/u],
  [/\bempire\b/u, /\b(?:emperors?|empress(?:es)?|kings?|queens?|monarchs?|pharaohs?|tlatoani|incas?|sultans?|shahs?|khans?|khagans?|ilkhans?|tsars?|rulers?)\b/u],
  [/\brepublic\b/u, /\b(?:presidents?|consuls?|chairm[ae]n|doges?)\b/u],
]

const foldName = (name) => name.normalize('NFD').replace(/\p{M}/gu, '').replace(/['’]/gu, '').toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/gu, ' ').trim()
const nameCore = (name) => foldName(name).replace(REALM_KIND_WORDS, ' ').replace(/\s+/gu, ' ').trim()

// Each polity by every name it goes by, and by the core of its name, built once per pack.
const realmIndexes = new WeakMap()

function realmIndex(pack) {
  if (realmIndexes.has(pack)) return realmIndexes.get(pack)
  const byName = new Map()
  const byCore = new Map()
  const add = (map, key, id) => {
    if (!map.has(key)) map.set(key, new Set())
    map.get(key).add(id)
  }
  for (const [id, realm] of Object.entries({ ...EXTRA_REALM_FACTS, ...(pack.realms ?? {}) })) {
    if (!realm.label) continue
    for (const name of [realm.label, ...(realm.names ?? [])]) add(byName, foldName(name), id)
    add(byCore, nameCore(realm.label), id)
  }
  const index = { byName, byCore }
  realmIndexes.set(pack, index)
  return index
}

function hasSovereignLine(pack, candidateId) {
  if (!candidateId) return false
  return realmOffices(pack, candidateId).some((office) => !isSubordinateOffice(pack.offices?.[office.id]))
}

// Which polity a realm on the map is. The map's item is only as good as its record: Old Kingdom
// of Norway carries a queen's item, and Han Dynasty a family's. An item that is no polity, or one
// that goes by another name where one polity does go by this name, gives way to the name — unless
// the reconciled id already carries a sovereign office line and the namesake duplicate has none
// (e.g. Q12544 Byzantine Empire shown as "Eastern Roman Empire" vs empty Q137185582).
function realmIdentity(pack, id, names, year) {
  const { byName, byCore } = realmIndex(pack)
  const known = id ? realmRecordOf(pack, id) : null
  const idHasLine = hasSovereignLine(pack, id)
  // Never overwrite a verified reconciled polity QID that already carries its own active sovereign line
  // with a namesake polity elsewhere (e.g. Mamluk Sultanate of Egypt Q282428 vs Mamluk dynasty of Delhi).
  if (idHasLine && known && realmAlive(known, year)) return id
  // A polity whose own name this is outranks an item that only counts it among its other names.
  // One that had ended by then is another state of that name.
  const titled = names.flatMap((name) => [...(byName.get(foldName(name)) ?? [])].filter((candidate) => {
    const record = realmRecordOf(pack, candidate)
    return record?.label && foldName(record.label) === foldName(name) && realmAlive(record, year)
  }))
  if (titled.includes(id) && idHasLine) return id
  const titledWithLine = titled.filter((cand) => hasSovereignLine(pack, cand))
  if (titledWithLine.length === 1) return titledWithLine[0]
  if (titled.length === 1 && idHasLine) return titled[0]
  if (known && idHasLine && names.some((name) => byName.get(foldName(name))?.has(id))) return id
  const aliased = names.flatMap((name) => {
    const allFound = [...(byName.get(foldName(name)) ?? [])]
    if (allFound.length === 1) return allFound
    const withLine = allFound.filter((cand) => {
      const rec = realmRecordOf(pack, cand)
      return rec && realmAlive(rec, year) && hasSovereignLine(pack, cand)
    })
    return withLine.length === 1 ? withLine : []
  })
  if (aliased.length > 0 && hasSovereignLine(pack, aliased[0])) return aliased[0]
  // When a period/empire variant item lacks its own office line (e.g. "Chola Empire" Q6806806 vs
  // "Chola dynasty" Q151148, "Heian Japan" Q193292 vs "Japan" Q17, or "Early Dynastic Period of
  // Egypt" Q187979 vs "Ancient Egypt" Q11768), resolve via shared core, polity family core, or tail.
  if (!idHasLine) {
    const { byFamilyCore } = polityFamilyIndex(pack)
    for (const name of names) {
      const core = nameCore(name)
      const tailWord = foldName(name).split(' ').at(-1) ?? ''
      for (const key of [core, tailWord]) {
        if (!key || key.length < 4) continue
        const coreHits = [...(byCore.get(key) ?? [])].filter((cand) => {
          const rec = realmRecordOf(pack, cand)
          return rec && realmAlive(rec, year) && hasSovereignLine(pack, cand)
        })
        if (coreHits.length === 1) return coreHits[0]
      }
      const famCore = polityFamilyCore(name)
      if (famCore && famCore.length >= 4 && !GENERIC_FAMILY_CORES.has(famCore)) {
        const famHits = [...(byFamilyCore.get(famCore) ?? [])].filter((cand) => {
          const rec = realmRecordOf(pack, cand)
          return rec && realmAlive(rec, year) && compassCompatible(name, rec.label) && hasSovereignLine(pack, cand)
        })
        if (famHits.length === 1) return famHits[0]
        if (famHits.length > 1) {
          // If every matching family realm points to the same primary sovereign office (e.g.
          // Ancient Egypt Q11768 & Egyptian Empire Q180568 both point to Pharaoh Q37110), pick
          // the dated enclosing realm cleanly so clicking Early Dynastic Egypt shows Pharaohs!
          const primaryOfficeIds = new Set(
            famHits.map((cand) => realmOffices(pack, cand).find((off) => !isSubordinateOffice(pack.offices?.[off.id]))?.id).filter(Boolean),
          )
          if (primaryOfficeIds.size === 1) {
            const datedHit = famHits.find((cand) => {
              const rec = realmRecordOf(pack, cand)
              return rec && (rec.start !== undefined || rec.end !== undefined)
            })
            return datedHit ?? famHits[0]
          }
        }
      }
    }
  }
  return known || !pack.realms ? id : null
}

const realmAlive = (realm, year) => (realm.start ?? -Infinity) <= year && year <= (realm.end ?? Infinity)

// Whether an office belongs to another state of the moment: one with its own dates, alive in
// that year, that does not lie inside this realm's own span. North Vietnam's president is no
// ruler of South Vietnam, while the Kingdom of Yugoslavia is a part of Yugoslavia's story.
function heldElsewhere(pack, office, identity, year) {
  const own = pack.realms?.[identity]
  if (!own) return false
  return Object.keys(office.realms).some((other) => {
    const realm = pack.realms?.[other]
    if (other === identity || !realm || realm.start === undefined || realm.end === undefined || !realmAlive(realm, year)) return false
    return !((own.start ?? -Infinity) <= realm.start && realm.end <= (own.end ?? Infinity))
  })
}

// Top offices titled for a realm of that name: "Monarch of Norway" for Old Kingdom of Norway,
// "Byzantine emperor" for the Byzantine Empire. The name must follow the title's "of", with no
// other word such as "South" before it, or be all of the title but the rank; the title must suit
// what the name says the realm is, and the office must not be another living state's.
function officesNamedFor(pack, names, identity, year) {
  const entries = names.map((name) => ({ core: nameCore(name), folded: foldName(name) })).filter(({ core }) => core.length >= 3)
  return Object.entries(pack.offices)
    .filter(([, office]) => {
      const title = foldName(office.label)
      if (isSubordinateOffice(office) || !RULER_TITLE.test(title) || /\bconsort\b/u.test(title)) return false
      return entries.some(({ core, folded }) => {
        const rank = RANK_OF_REALM.find(([kind]) => kind.test(folded))?.[1]
        if (rank && !rank.test(title)) return false
        const named = title.match(/\bof (?:the )?(.+)$/u)?.[1].replace(TITLE_FILLER_WORDS, ' ').replace(/\s+/gu, ' ').trim() === core
        const ranked = title.startsWith(`${core} `) && RULER_TITLE.test(title.slice(core.length)) && title.split(' ').length === core.split(' ').length + 1
        return (named || ranked) && !heldElsewhere(pack, office, identity, year)
      })
    })
    .map(([id, office]) => {
      const resolved = resolveTrack(pack, id)
      return { id: resolved?.id ?? id, label: resolved?.label ?? office.label, holders: resolved?.total ?? 0 }
    })
    .sort((left, right) => right.holders - left.holders || left.label.localeCompare(right.label))
}

// An office is an umbrella over several realms when its holders were subjects of many polities
// and of none in the main: its title says nothing of which realm a holder ruled.
const UMBRELLA_POLITIES = 6
const UMBRELLA_LARGEST_SHARE = 0.4

function isUmbrellaOffice(pack, officeId) {
  const shares = new Map()
  let holders = 0
  for (const tenure of pack.tenures) {
    if (tenure.office !== officeId) continue
    holders += 1
    for (const realm of pack.people[tenure.person].citizenOf ?? []) shares.set(realm, (shares.get(realm) ?? 0) + 1)
  }
  return shares.size >= UMBRELLA_POLITIES && maxNumber(shares.values()) / holders < UMBRELLA_LARGEST_SHARE
}

// The polities a realm's own phases go by: Eastern Han within the Han, by name and by dates.
// Sub-phases with a compass qualifier ("Northern Song dynasty") also admit their enclosing whole
// dynasty ("Song dynasty") when Wikidata records emperors' P27 citizenship on the whole dynasty,
// without admitting sibling compass regimes ("Southern Song" or "Northern Han").
function realmPhases(pack, realmId) {
  const realm = realmRecordOf(pack, realmId)
  if (!realm?.label) return new Set([realmId])
  const hasCompass = /\b(?:north|south|east|west|northern|southern|eastern|western|later|former)\b/iu.test(realm.label)
  const core = nameCore(realm.label)
  const candidates = [...(realmIndex(pack).byCore.get(core) ?? [])]
  if (hasCompass) {
    const enclosing = candidates.filter((other) => {
      const otherRealm = realmRecordOf(pack, other)
      if (!otherRealm?.label || other === realmId) return false
      if (/\b(?:north|south|east|west|northern|southern|eastern|western|later|former)\b/iu.test(otherRealm.label)) return false
      return (otherRealm.start ?? Number.NEGATIVE_INFINITY) <= (realm.start ?? Number.NEGATIVE_INFINITY)
        && (realm.end ?? Number.POSITIVE_INFINITY) <= (otherRealm.end ?? Number.POSITIVE_INFINITY)
    })
    return new Set([realmId, ...enclosing])
  }
  const inside = (otherRealm) => Boolean(otherRealm)
    && (realm.start ?? Number.NEGATIVE_INFINITY) <= (otherRealm.start ?? Number.NEGATIVE_INFINITY)
    && (otherRealm.end ?? Number.POSITIVE_INFINITY) <= (realm.end ?? Number.POSITIVE_INFINITY)
  return new Set([realmId, ...candidates.filter((other) => inside(realmRecordOf(pack, other)))])
}

// How long after a state ended a holder can still be taken for its subject: Li Zicheng and the
// last Ming claimants are no rulers of the Qing, however the map's years fall.
const CITIZENSHIP_ECHO_YEARS = 20

// Whether a holder ruled as this realm's own: they are recorded as a citizen of this realm (or one
// of its phases), and every other polity they were a citizen of either ended well before they took
// the office OR was a predecessor state that began before this realm and ended by the close of
// their reign (so dynasty founders like Emperor Wen of Sui or Emperor Gaozu of Tang are not dropped
// for having lived under the regime they replaced).
function ruledAsSubject(pack, tenure, phases) {
  const start = startYear(tenure)
  const end = tenure.end?.year ?? start
  const citizenOf = pack.people[tenure.person]?.citizenOf ?? []
  if (!citizenOf.some((realm) => phases.has(realm))) return false
  const phaseStarts = [...phases].map((id) => realmRecordOf(pack, id)?.start).filter((y) => typeof y === 'number')
  const ownStart = phaseStarts.length > 0 ? minNumber(phaseStarts) : Number.POSITIVE_INFINITY
  return citizenOf.every((realm) => {
    if (phases.has(realm)) return true
    const other = realmRecordOf(pack, realm)
    if (!other) return true
    const otherEnd = other.end ?? Number.POSITIVE_INFINITY
    if (otherEnd < start - CITIZENSHIP_ECHO_YEARS) return true
    const otherStart = other.start ?? Number.NEGATIVE_INFINITY
    return otherStart < ownStart && otherEnd <= end + 15
  })
}

// Umbrella offices held in a year by the subjects of this realm: nothing ties Emperor of China to
// the Qing, but the Kangxi Emperor was a subject of it. A named office such as Sultan of
// Yogyakarta is its own realm's, whatever empire its holder lived under.
function umbrellaOffices(pack, phases) {
  const offices = new Map()
  for (const tenure of pack.tenures) {
    if (!pack.people[tenure.person].citizenOf?.some((realm) => phases.has(realm))) continue
    const office = pack.offices[tenure.office]
    if (!isSubordinateOffice(office) && RULER_TITLE.test(foldName(office.label))) offices.set(tenure.office, (offices.get(tenure.office) ?? 0) + 1)
  }
  return [...offices].filter(([office]) => isUmbrellaOffice(pack, office))
    .sort((left, right) => right[1] - left[1])
    .map(([office]) => ({ id: office, label: pack.offices[office].label }))
}

// The members of the houses a dynasty's realm is named for: the Tang Dynasty is the Tang house.
function dynastyMembers(pack, names) {
  const cores = new Set(names.filter((name) => /\b(?:dynasty|house)\b/iu.test(name)).map(nameCore).filter((core) => core.length >= 3))
  const members = new Set()
  if (cores.size === 0) return members
  const houses = new Set(Object.keys(pack.houses).filter((id) => cores.has(nameCore(pack.houses[id].label))))
  for (const [id, person] of Object.entries(pack.people)) {
    if (person.houses?.some((house) => houses.has(house))) members.add(id)
  }
  return members
}

// An office's (or stitched track's) line in a year. `belongs` narrows it to the tenures of this
// realm, whose neighbours are then this realm's too.
function officeLine(pack, office, year, belongs = () => true) {
  const resolved = resolveTrack(pack, office.id)
  const all = resolved ? resolved.dated : inSuccessionOrder(pack, pack.tenures.filter((tenure) => tenure.office === office.id)).filter((tenure) => startYear(tenure) !== null)
  const held = all.filter((tenure, index) => {
    const years = heldYears(pack, all, index)
    return years && years.start <= year && year <= years.end && belongs(tenure)
  })
  return {
    office: resolved ? { id: resolved.id, label: resolved.label } : office,
    tenures: all.filter(belongs),
    held,
  }
}

const NEIGHBOUR_GAP_YEARS = 30
// Early foundation tolerance: when Cliopatria draws a realm from its traditional founding (e.g.
// Old Kingdom of Norway from 866/872 CE before Wikidata's 924 CE date on Harald Fairhair), still
// surface the first recorded monarch as `after` instead of a dead-end empty office.
const FIRST_HOLDER_GAP_YEARS = 65

/**
 * Who held a realm's highest office in one year, and who came just before and after, or nothing
 * when no line fits the realm: a wrong ruler is worse than none. A realm's line is looked for in
 * its own offices (stitched across crown title renames), then in umbrella offices its subjects
 * held, then in offices titled for its name, then in its dynasty's. Offices go in rank order, as
 * a realm can change the title of its head of state. A tenure counts only with a date of its own;
 * an undated one cannot be said to fall in any year.
 */
export function rulersAt(pack, realm, year) {
  const { id, names = [] } = typeof realm === 'string' ? { id: realm } : realm
  const identity = realmIdentity(pack, id, names, year)
  const offices = identity ? realmOffices(pack, identity).filter((office) => !isSubordinateOffice(pack.offices[office.id])) : []
  const ruled = offices.filter((office) => RULER_TITLE.test(foldName(office.label)))
  const ownPhases = identity ? realmPhases(pack, identity) : new Set()
  const belongsToOwnOrShared = (officeId) => {
    const isCuratedTrack = Boolean(trackRegistry(pack).tracksById.get(officeId)?.curated)
    const linkedRealms = Object.keys(pack.offices?.[officeId]?.realms ?? {})
    if (linkedRealms.length < 3 || !identity || isCuratedTrack) return () => true
    const ownRec = realmRecordOf(pack, identity)
    const ownCore = ownRec?.label ? nameCore(ownRec.label) : ''
    const umbrella = isUmbrellaOffice(pack, officeId) && pack.tenures.some((t) => (
      t.office === officeId && (pack.people[t.person]?.citizenOf ?? []).some((r) => ownPhases.has(r))
    ))
    const allDatedForOffice = umbrella
      ? inSuccessionOrder(pack, pack.tenures.filter((t) => t.office === officeId)).filter((t) => startYear(t) !== null)
      : []
    const citizenActiveInYear = umbrella && allDatedForOffice.some((t, idx) => {
      const yrs = heldYears(pack, allDatedForOffice, idx)
      return yrs && yrs.start <= year && year <= yrs.end && ruledAsSubject(pack, t, ownPhases)
    })
    return (tenure) => {
      const cit = pack.people[tenure.person]?.citizenOf ?? []
      if (umbrella) {
        if (cit.length > 0) return ruledAsSubject(pack, tenure, ownPhases)
        return !citizenActiveInYear
      }
      if (cit.length === 0 || cit.some((r) => ownPhases.has(r))) return true
      // Exclude only if the holder's citizenship names a contemporaneous rival polity in the same
      // shared office — never a sub-dynasty nested inside ownRec (e.g. 19th Dynasty inside New Kingdom
      // of Egypt) nor an enclosing civilizational umbrella (Ancient Egypt, China).
      const hasRivalCoexisting = cit.some((r) => {
        if (!linkedRealms.includes(r) || ownPhases.has(r)) return false
        const rRec = realmRecordOf(pack, r)
        if (!rRec || !realmAlive(rRec, year)) return false
        if (ownCore && rRec.label && nameCore(rRec.label) === ownCore) return false
        if (ownRec) {
          const rStart = rRec.start ?? Number.NEGATIVE_INFINITY
          const rEnd = rRec.end ?? Number.POSITIVE_INFINITY
          const oStart = ownRec.start ?? Number.NEGATIVE_INFINITY
          const oEnd = ownRec.end ?? Number.POSITIVE_INFINITY
          if ((rStart <= oStart && oEnd <= rEnd) || (oStart <= rStart && rEnd <= oEnd)) return false
        }
        return true
      })
      return !hasRivalCoexisting
    }
  }
  // Prefer the office whose title matches the realm's own rank ("Sultan" for Mamluk Sultanate over
  // ceremonial Cairo "Abbasid caliph") when multiple sovereign offices attach to the same realm.
  const expectedRankRe = names
    .map((n) => RANK_OF_REALM.find(([kind]) => kind.test(foldName(n)))?.[1])
    .find(Boolean) ?? null
  const orderedOwnOffices = [...(ruled.length > 0 ? ruled : offices)].sort((a, b) => {
    if (!expectedRankRe) return 0
    return Number(expectedRankRe.test(foldName(b.label))) - Number(expectedRankRe.test(foldName(a.label)))
  })
  // A realm with a line of its own is read from it alone. A gap there is a gap, not a reason to
  // borrow some other office — unless its attached office has zero dated tenures at all (e.g. bare undated title).
  const own = orderedOwnOffices.map((office) => officeLine(pack, office, year, belongsToOwnOrShared(office.id)))
  let line = own.find((candidate) => candidate.held.length > 0)
  let fallbackDiscovered = null
  if (own.length === 0 || (!line && own.every((candidate) => candidate.tenures.length === 0))) {
    const known = pack.realms?.[identity]
    if (known?.label && realmAlive(known, year)) {
      const phases = realmPhases(pack, identity)
      const umb = umbrellaOffices(pack, phases).map((office) => officeLine(pack, office, year, (tenure) => ruledAsSubject(pack, tenure, phases)))
      fallbackDiscovered ??= umb[0] ?? null
      line = umb.find((candidate) => candidate.held.length > 0)
    }
    if (!line) {
      const named = officesNamedFor(pack, names, identity, year).map((office) => officeLine(pack, office, year))
      fallbackDiscovered ??= named[0] ?? null
      line = named.find((candidate) => candidate.held.length > 0)
    }
    if (!line) {
      const members = dynastyMembers(pack, names)
      const held = [...new Set(pack.tenures.filter((tenure) => members.has(tenure.person)).map((tenure) => tenure.office))]
        .filter((office) => !isSubordinateOffice(pack.offices[office]))
        .map((office) => ({ id: office, label: pack.offices[office].label }))
      const dyn = held.map((office) => officeLine(pack, office, year, (tenure) => members.has(tenure.person)))
      fallbackDiscovered ??= dyn[0] ?? null
      line = dyn.find((candidate) => candidate.held.length > 0)
    }
  }
  line ??= own[0] ?? fallbackDiscovered
  if (!line) return { office: null, rulers: [], before: null, after: null }
  const { office, tenures, held } = line
  const named = new Set(held.map((tenure) => tenure.person))
  const person = (personId) => (personId && Object.hasOwn(pack.people, personId) && !named.has(personId) ? { id: personId, label: pack.people[personId].label } : null)
  const inLine = (personId) => tenures.some((tenure) => tenure.person === personId)
  // Neighbours stand next to the reign: a line that breaks off for centuries has none.
  const from = held[0] ? startYear(held[0]) : year
  const to = held.at(-1)?.end?.year ?? year
  const earlier = tenures.filter((tenure) => startYear(tenure) <= year && !named.has(tenure.person)).at(-1)
  const later = tenures.find((tenure) => startYear(tenure) > year && !named.has(tenure.person))
  const beforeNear = earlier && from - (earlier.end?.year ?? startYear(earlier)) <= NEIGHBOUR_GAP_YEARS
  const afterGapLimit = !earlier && held.length === 0 ? FIRST_HOLDER_GAP_YEARS : NEIGHBOUR_GAP_YEARS
  const afterNear = later && startYear(later) - to <= afterGapLimit
  return {
    office: { id: office.id, label: office.label },
    rulers: joinedRulers(pack, held),
    before: (inLine(held[0]?.replaces) ? person(held[0].replaces) : null) ?? (beforeNear ? person(earlier.person) : null),
    after: (inLine(held.at(-1)?.replacedBy) ? person(held.at(-1).replacedBy) : null) ?? (afterNear ? person(later.person) : null),
  }
}

const FAMILY_LIMIT = 160

// Parents, children and partners of every person, built once per pack.
const familyIndexes = new WeakMap()

function familyIndex(pack) {
  if (familyIndexes.has(pack)) return familyIndexes.get(pack)
  const add = (map, key, value) => {
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(value)
  }
  const parents = new Map()
  const children = new Map()
  const partners = new Map()
  const siblings = new Map()
  // Ties the source calls debated, each way round.
  const disputed = new Map()
  // Adoptive parents keyed by child id -> Set<parentId> (read from both edge.adopted and person.adoptedParentIds).
  const adopted = new Map()
  const addAdopted = (childId, parentId) => {
    if (!adopted.has(childId)) adopted.set(childId, new Set())
    adopted.get(childId).add(parentId)
  }
  for (const edge of pack.edges) {
    if (edge.kind === 'parent-of') {
      add(children, edge.subject, edge.object)
      add(parents, edge.object, edge.subject)
      if (edge.adopted) addAdopted(edge.object, edge.subject)
    } else if (edge.kind === 'partner-of') {
      add(partners, edge.subject, edge.object)
      add(partners, edge.object, edge.subject)
    } else if (edge.kind === 'sibling-of') {
      add(siblings, edge.subject, edge.object)
      add(siblings, edge.object, edge.subject)
    } else continue
    if (edge.disputed) {
      add(disputed, edge.subject, edge.object)
      add(disputed, edge.object, edge.subject)
    }
  }
  for (const [personId, person] of Object.entries(pack.people ?? {})) {
    if (!Array.isArray(person?.adoptedParentIds)) continue
    const knownParents = new Set(parents.get(personId) ?? [])
    for (const parentId of person.adoptedParentIds) {
      if (knownParents.has(parentId)) addAdopted(personId, parentId)
    }
  }
  const index = { parents, children, partners, siblings, disputed, adopted }
  familyIndexes.set(pack, index)
  return index
}

function familyRecord(pack, id, ruling) {
  const person = pack.people[id]
  return {
    id,
    label: person.label,
    ...(person.born ? { born: person.born.year } : {}),
    ...(person.died ? { died: person.died.year } : {}),
    houses: (person.houses ?? []).map((house) => pack.houses[house].label),
    ruled: ruling.has(id),
  }
}

function familyGraph(pack, ids, ruling) {
  const shown = [...ids].slice(0, FAMILY_LIMIT)
  const kept = new Set(shown)
  const { adopted } = familyIndex(pack)
  return {
    people: shown.map((id) => familyRecord(pack, id, ruling)),
    edges: pack.edges
      .filter((edge) => (edge.kind === 'parent-of' || edge.kind === 'partner-of') && kept.has(edge.subject) && kept.has(edge.object))
      .map(({ kind, subject, object, adopted: edgeAdopted }) => ({
        kind,
        subject,
        object,
        ...(kind === 'parent-of' && (edgeAdopted || adopted.get(object)?.has(subject)) ? { adopted: true } : {}),
      })),
    truncated: ids.size > FAMILY_LIMIT,
  }
}

/**
 * The family around an office in a span of years: its holders, the relatives who connect them
 * (a parent or grandparent two holders share, a partner who is a holder's parent), and nothing
 * else, so a line of kings reads as one family and not as everyone they knew.
 */
export function officeFamily(pack, officeId, range = {}) {
  const line = officeSuccession(pack, officeId, range)
  if (!line) return null
  const { parents, partners } = familyIndex(pack)
  const holders = new Set(line.holders.map((holder) => holder.id))
  const ids = new Set(holders)
  // Who each holder descends from, two generations up.
  const reachedBy = new Map()
  for (const holder of holders) {
    let generation = [holder]
    for (let step = 0; step < 2; step += 1) {
      generation = generation.flatMap((id) => parents.get(id) ?? [])
      for (const ancestor of generation) {
        if (!reachedBy.has(ancestor)) reachedBy.set(ancestor, new Set())
        reachedBy.get(ancestor).add(holder)
      }
    }
  }
  for (const [ancestor, descendants] of reachedBy) {
    if (descendants.size >= 2) ids.add(ancestor)
  }
  // A parent of someone shown, who is the partner of someone shown, completes the couple.
  for (const id of [...ids]) {
    for (const partner of partners.get(id) ?? []) {
      if ((familyIndex(pack).children.get(partner) ?? []).some((child) => ids.has(child))) ids.add(partner)
    }
  }
  return { office: { id: line.id, label: line.label }, ...familyGraph(pack, ids, holders) }
}

/** One person's line: ancestors and descendants `generations` steps away, with their partners. */
export function personFamily(pack, personId, generations = 2) {
  if (!Object.hasOwn(pack.people, personId)) return null
  const { parents, children, partners } = familyIndex(pack)
  // Their own partners first: a very long family is cut short at the far end.
  const ids = new Set([personId, ...(partners.get(personId) ?? [])])
  for (const relation of [parents, children]) {
    let generation = [personId]
    for (let step = 0; step < generations; step += 1) {
      generation = generation.flatMap((id) => relation.get(id) ?? [])
      for (const id of generation) ids.add(id)
    }
  }
  for (const id of [...ids]) {
    for (const partner of partners.get(id) ?? []) ids.add(partner)
  }
  const ruling = new Set(pack.tenures.filter((tenure) => ids.has(tenure.person)).map((tenure) => tenure.person))
  return { person: { id: personId, label: pack.people[personId].label }, ...familyGraph(pack, ids, ruling) }
}

// ---- The family graph, in parts --------------------------------------------------------------
// The tree is drawn from records: each person with every relative's id (a person's kin lists are
// whole, never cut), so the screen can say how many relatives are not shown yet and load them on
// request. Nothing is dropped to fit; a very large set is paged, and says how many are left.

const PAGE_LIMIT = 80

const bornOf = (pack, id) => pack.people[id]?.born?.year ?? pack.people[id]?.died?.year ?? Number.MAX_SAFE_INTEGER
const inBirthOrder = (pack, ids) => [...ids].sort((left, right) => bornOf(pack, left) - bornOf(pack, right) || left.localeCompare(right))

const rulerIndexes = new WeakMap()

function rulers(pack) {
  if (!rulerIndexes.has(pack)) rulerIndexes.set(pack, new Set(pack.tenures.map((tenure) => tenure.person)))
  return rulerIndexes.get(pack)
}

/**
 * The record of one person for the graph. A life whose death is before its birth is a data error
 * in the source, so neither date is given and `dateIssue` says why; the dates keep their
 * precision, so a coarse one can be read as an estimate.
 */
export function treeRecord(pack, id) {
  const person = pack.people[id]
  const { parents, children, partners, siblings, disputed, adopted } = familyIndex(pack)
  const impossible = isImpossibleLife(person.born, person.died)
  const primaryHouse = primaryHouseOf(pack, id)
  const sex = normalizeLineageSex(person.sex)
  const orderedParents = inBirthOrder(pack, parents.get(id) ?? [])
  const adoptedSet = adopted.get(id)
  const adoptedParents = adoptedSet ? orderedParents.filter((parentId) => adoptedSet.has(parentId)) : []
  return {
    id,
    label: person.label,
    ...(sex ? { sex } : {}),
    ...(person.summary ? { summary: person.summary } : {}),
    ...(person.referenceUrl ? { referenceUrl: person.referenceUrl } : {}),
    ...(person.born && !impossible ? { born: person.born } : {}),
    ...(person.died && !impossible ? { died: person.died } : {}),
    ...(impossible ? { dateIssue: 'The recorded birth is after the recorded death.' } : {}),
    birthplace: resolvePlace(pack, person.birthplace),
    deathplace: resolvePlace(pack, person.deathplace),
    houses: (person.houses ?? []).map((house) => ({ id: house, label: pack.houses[house].label })),
    ...(primaryHouse ? { primaryHouse } : {}),
    ruled: rulers(pack).has(id),
    parents: orderedParents,
    ...(adoptedParents.length > 0 ? { adoptedParents } : {}),
    children: inBirthOrder(pack, children.get(id) ?? []),
    partners: inBirthOrder(pack, partners.get(id) ?? []),
    siblings: inBirthOrder(pack, siblings.get(id) ?? []),
    ...(disputed.has(id) ? { disputed: [...new Set(disputed.get(id))] } : {}),
  }
}

/** Records for these people; ids no one holds are left out. */
export function treePeople(pack, ids) {
  return [...new Set(ids)].slice(0, PAGE_LIMIT).filter((id) => Object.hasOwn(pack.people, id)).map((id) => treeRecord(pack, id))
}

/** The first view of a person's family: them, their partners, and two generations up and one down. */
export function treeStart(pack, personId, up = 2, down = 1) {
  if (!Object.hasOwn(pack.people, personId)) return null
  const { parents, children, partners } = familyIndex(pack)
  const ids = new Set([personId, ...(partners.get(personId) ?? [])])
  // Two generations up, one down: a person with many descendants opens readable, and each
  // child and grandchild is a press away (the expanders count them).
  for (const [relation, reach] of [[parents, up], [children, down]]) {
    let generation = [personId]
    for (let step = 0; step < reach; step += 1) {
      generation = generation.flatMap((id) => relation.get(id) ?? [])
      for (const id of generation) ids.add(id)
    }
  }
  const shown = inBirthOrder(pack, ids)
  // The person first, so a paged start never cuts them away.
  const ordered = [personId, ...shown.filter((id) => id !== personId)]
  return { root: personId, ids: ordered, people: ordered.slice(0, PAGE_LIMIT).map((id) => treeRecord(pack, id)), total: ordered.length }
}

const TREE_RELATIONS = new Set(['parents', 'children', 'partners', 'siblings'])

/** One page of a person's parents, children, partners or siblings. */
export function treeRelatives(pack, personId, relation, offset = 0, limit = 30) {
  if (!Object.hasOwn(pack.people, personId) || !TREE_RELATIONS.has(relation)) return null
  const index = familyIndex(pack)[relation]
  const all = inBirthOrder(pack, index.get(personId) ?? [])
  return { total: all.length, people: all.slice(offset, offset + Math.min(limit, PAGE_LIMIT)).map((id) => treeRecord(pack, id)) }
}

const houseIndexes = new WeakMap()

function houseMemberIds(pack, houseId) {
  if (!houseIndexes.has(pack)) {
    const byHouse = new Map()
    for (const [id, person] of Object.entries(pack.people)) {
      for (const house of person.houses ?? []) {
        if (!byHouse.has(house)) byHouse.set(house, [])
        byHouse.get(house).push(id)
      }
    }
    houseIndexes.set(pack, byHouse)
  }
  const ids = houseIndexes.get(pack).get(houseId) ?? []
  // Those who held an office first, then by birth: the part of a dynasty most readers come for.
  return [...ids].sort((left, right) => Number(rulers(pack).has(right)) - Number(rulers(pack).has(left)) || bornOf(pack, left) - bornOf(pack, right) || left.localeCompare(right))
}

/** A house in short: how many members, who held office, when they lived, and where they ruled. */
export function houseSummary(pack, houseId) {
  if (!Object.hasOwn(pack.houses, houseId)) return null
  const ids = houseMemberIds(pack, houseId)
  const years = ids.flatMap((id) => [pack.people[id].born?.year, pack.people[id].died?.year]).filter((year) => year !== undefined)
  const members = new Set(ids)
  const held = pack.tenures.filter((tenure) => members.has(tenure.person))
  const realmCounts = new Map()
  for (const tenure of held) {
    for (const realm of Object.keys(pack.offices[tenure.office]?.realms ?? {})) realmCounts.set(realm, (realmCounts.get(realm) ?? 0) + 1)
  }
  const ruling = ids.filter((id) => rulers(pack).has(id))
  const firstHeld = new Map()
  for (const tenure of held) {
    const year = startYear(tenure)
    if (year !== null) firstHeld.set(tenure.person, Math.min(year, firstHeld.get(tenure.person) ?? Infinity))
  }
  return {
    id: houseId,
    label: pack.houses[houseId].label,
    members: ids.length,
    rulers: ruling.length,
    ...(years.length > 0 ? { from: minNumber(years), to: maxNumber(years) } : {}),
    realms: [...realmCounts].sort((left, right) => right[1] - left[1]).slice(0, 3).map(([id]) => ({ id, label: pack.realms?.[id]?.label ?? id })),
    // The first rulers by when they held office, as Wikidata dates them.
    firstRulers: ruling.filter((id) => firstHeld.has(id)).map((id) => ({ id, label: pack.people[id].label, year: firstHeld.get(id) })).sort((left, right) => left.year - right.year).slice(0, 6).map(({ id, label }) => ({ id, label })),
    earliest: ids.length > 0 ? { id: inBirthOrder(pack, ids)[0], label: pack.people[inBirthOrder(pack, ids)[0]].label } : null,
  }
}

/** One page of a house's members, rulers first. */
export function houseMembers(pack, houseId, offset = 0, limit = 40) {
  if (!Object.hasOwn(pack.houses, houseId)) return null
  const ids = houseMemberIds(pack, houseId)
  return { total: ids.length, people: ids.slice(offset, offset + Math.min(limit, PAGE_LIMIT)).map((id) => treeRecord(pack, id)) }
}

/**
 * One page of an office's (or stitched crown track's) holders in order of holding, for a graph of
 * the line, together with immediate bridging non-holders (shared parents, intermediate parent-child
 * links, or shared partners connecting two holders on the page) so dynasties connect instead of
 * fragmenting. When `focus` is given and lies outside `[offset, offset + limit)`, centers the page
 * window around `focus` so the selected ruler is always drawn.
 */
export function officeHolders(pack, officeId, range = {}, offset = 0, limit = 40, { focus = '' } = {}) {
  const line = officeSuccession(pack, officeId, range)
  if (!line) return null
  const combinedHolders = [...line.holders, ...(line.undatedHolders ?? [])]
  const allIds = [...new Set(combinedHolders.map((holder) => holder.id))]
  const allHolderSet = new Set(allIds)
  // Combine multiple terms in this office into one summary reign span per holder.
  const reignByHolder = new Map()
  for (const holder of line.holders) {
    if (!holder.start && !holder.end) continue
    const prior = reignByHolder.get(holder.id)
    if (!prior) {
      reignByHolder.set(holder.id, { ...(holder.start ? { start: holder.start } : {}), ...(holder.end ? { end: holder.end } : {}) })
      continue
    }
    const start = prior.start && holder.start ? (holder.start.year < prior.start.year ? holder.start : prior.start) : (prior.start ?? holder.start)
    const end = prior.end && holder.end ? (holder.end.year > prior.end.year ? holder.end : prior.end) : (prior.end ?? holder.end)
    reignByHolder.set(holder.id, { ...(start ? { start } : {}), ...(end ? { end } : {}) })
  }

  const pageSize = Math.min(Math.max(0, limit), PAGE_LIMIT)
  let windowStart = Math.max(0, offset)
  if (focus && pageSize > 0) {
    const focusIndex = allIds.indexOf(focus)
    if (focusIndex !== -1 && (focusIndex < windowStart || focusIndex >= windowStart + pageSize)) {
      windowStart = Math.max(0, Math.min(
        focusIndex - Math.floor(pageSize / 2),
        Math.max(0, allIds.length - pageSize),
      ))
    }
  }

  const pageIds = allIds.slice(windowStart, windowStart + pageSize)
  const pageSet = new Set(pageIds)
  const { parents, children, partners } = familyIndex(pack)

  // Compute current holder-only connected components on the page using union-find, then greedily
  // add only bridging non-holders that actually merge distinct holder components so dynasties
  // connect without cluttering the graph with redundant spouses.
  const parentOf = new Map(pageIds.map((id) => [id, id]))
  const find = (id) => {
    let cur = id
    while (parentOf.get(cur) !== cur) {
      parentOf.set(cur, parentOf.get(parentOf.get(cur)))
      cur = parentOf.get(cur)
    }
    return cur
  }
  const unite = (left, right) => {
    const a = find(left)
    const b = find(right)
    if (a !== b) parentOf.set(a, b)
  }
  for (const id of pageIds) {
    for (const map of [parents, children, partners]) {
      for (const neighbor of map.get(id) ?? []) {
        if (pageSet.has(neighbor)) unite(id, neighbor)
      }
    }
  }

  // Candidate non-holder relatives (excluding other holders of this office so paging never
  // duplicates future pages) that link >= 2 holders on the page.
  const bridgeHolders = new Map()
  for (const holderId of pageIds) {
    const directKin = new Set([...(parents.get(holderId) ?? []), ...(children.get(holderId) ?? []), ...(partners.get(holderId) ?? [])])
    for (const relativeId of directKin) {
      if (allHolderSet.has(relativeId) || !Object.hasOwn(pack.people, relativeId)) continue
      if (!bridgeHolders.has(relativeId)) bridgeHolders.set(relativeId, new Set())
      bridgeHolders.get(relativeId).add(holderId)
    }
  }
  const bridgeBudget = Math.max(0, PAGE_LIMIT - pageIds.length)
  const candidates = [...bridgeHolders.entries()].filter(([, holders]) => holders.size >= 2)
  const bridgeIds = []
  const chosenBridges = new Set()
  while (bridgeIds.length < bridgeBudget) {
    let best = null
    for (const [id, holders] of candidates) {
      if (chosenBridges.has(id)) continue
      const roots = new Set([...holders].map((holderId) => find(holderId)))
      if (roots.size < 2) continue
      if (
        !best
        || roots.size > best.roots.size
        || (roots.size === best.roots.size && holders.size > best.holders.size)
        || (roots.size === best.roots.size && holders.size === best.holders.size && id < best.id)
      ) {
        best = { id, holders, roots }
      }
    }
    if (!best) break
    chosenBridges.add(best.id)
    bridgeIds.push(best.id)
    const [first, ...rest] = [...best.holders]
    for (const other of rest) unite(first, other)
  }

  const holderRecords = pageIds.map((id) => {
    const reign = reignByHolder.get(id)
    return { ...treeRecord(pack, id), ...(reign ? { reign } : {}) }
  })
  const bridgeRecords = bridgeIds.map((id) => ({ ...treeRecord(pack, id), bridging: true }))
  return {
    office: { id: line.id, label: line.label },
    offset: windowStart,
    total: allIds.length,
    people: [...holderRecords, ...bridgeRecords],
    hasEarlier: windowStart > 0,
    hasLater: windowStart + pageIds.length < allIds.length,
  }
}

// ---- Unified Reign Context (pure pack layer for GET /api/lineage/reign) -------------------------

function pickPrimaryOfficeForPerson(pack, personId) {
  const own = pack.tenures.filter((tenure) => tenure.person === personId && Object.hasOwn(pack.offices, tenure.office))
  if (own.length === 0) return null
  const citizenOf = new Set(pack.people[personId]?.citizenOf ?? [])
  const { tracksById } = trackRegistry(pack)
  const candidates = new Map()
  for (const tenure of own) {
    const canonicalId = resolveCanonicalOfficeId(pack, tenure.office)
    if (!canonicalId || candidates.has(canonicalId)) continue
    const resolved = resolveTrack(pack, canonicalId)
    if (!resolved) continue
    const trackDated = resolved.dated.filter((item) => item.person === personId)
    const isSub = isSubordinateOffice(pack.offices[canonicalId])
    const isCo = CO_OFFICE_RE.test(resolved.label)
    const isCurated = Boolean(tracksById.get(canonicalId)?.curated)
    const matchesCitizen = resolved.realms.some((realmId) => citizenOf.has(realmId))
    const isHead = Object.values(effectiveRealmsOf(pack, canonicalId)).some((kind) => kind !== 'applies-to-jurisdiction')
    const longestSpan = trackDated.reduce((best, item) => Math.max(best, (item.end?.year ?? startYear(item)) - startYear(item)), -1)
    const onlyHeldAs = trackDated.length > 0 && trackDated.every((item) => Boolean(item.heldAs))
    candidates.set(canonicalId, {
      id: canonicalId,
      hasDated: trackDated.length > 0,
      isSub,
      isCo,
      isCurated,
      matchesCitizen,
      isHead,
      onlyHeldAs,
      longestSpan,
      holders: resolved.total,
    })
  }
  const ranked = [...candidates.values()].sort((left, right) => (
    Number(left.isSub) - Number(right.isSub)
    || Number(right.hasDated) - Number(left.hasDated)
    || Number(left.onlyHeldAs) - Number(right.onlyHeldAs)
    || Number(left.isCo) - Number(right.isCo)
    || Number(right.matchesCitizen) - Number(left.matchesCitizen)
    || Number(right.isCurated) - Number(left.isCurated)
    || Number(right.isHead) - Number(left.isHead)
    || right.longestSpan - left.longestSpan
    || right.holders - left.holders
    || left.id.localeCompare(right.id)
  ))
  return ranked[0]?.id ?? null
}

function neighborFromTenure(pack, tenure) {
  if (!tenure || !Object.hasOwn(pack.people, tenure.person)) return null
  return {
    id: tenure.person,
    label: pack.people[tenure.person].label,
    ...(tenure.start ? { start: tenure.start } : {}),
    ...(tenure.end ? { end: tenure.end } : {}),
  }
}

// Resolves a specific tenure to its governing track, including time-sliced curated crown tracks
// (e.g. Castile/Aragon >= 1474/1479 -> Monarch of Spain, Capetians >= 987 -> Monarchs of France).
function resolveTrackIdForTenure(pack, tenure) {
  if (!tenure || !Object.hasOwn(pack.offices ?? {}, tenure.office)) return null
  const base = canonicalBaseOffice(pack, tenure.office)
  const { officeToTrack, tracksById } = trackRegistry(pack)
  const direct = officeToTrack.get(base)
  if (direct) return direct
  for (const track of tracksById.values()) {
    if (!track.curated) continue
    const matchesMember = track.members.some((member) => (
      member.officeId === base && tenureMatchesMemberFilter(tenure, member)
    ))
    if (matchesMember) return track.id
  }
  return base
}

function buildRealmFallbackNames(pack, wikidataIds, primaryName, officeLabel) {
  const names = []
  const seen = new Set()
  const add = (value) => {
    const trimmed = typeof value === 'string' ? value.trim() : ''
    if (trimmed.length < 3) return
    const folded = trimmed.toLocaleLowerCase('en-US')
    if (seen.has(folded)) return
    seen.add(folded)
    names.push(trimmed)
  }
  add(primaryName)
  for (const id of wikidataIds) {
    const record = realmRecordOf(pack, id)
    if (!record) continue
    add(record.label)
    for (const alias of record.names ?? []) add(alias)
  }
  // Also allow matching the polity core from sovereign titles like "King of Bohemia" -> "Bohemia"
  // when Cliopatria names a polity differently from Wikidata's primary realm label.
  const ofMatch = typeof officeLabel === 'string' ? officeLabel.match(/\bof\s+(?:the\s+)?(.+)$/iu) : null
  if (ofMatch) add(ofMatch[1])
  return names.slice(0, 6)
}

/**
 * Finds all OTHER dated sovereign offices/tracks that `personId` held concurrently during `span`
 * (excluding `primaryOfficeId` and subordinate/co-offices), returning prioritized realm queries
 * ready for `WorldAtlasService.realmSnapshotsIn()`.
 */
export function personConcurrentRealms(pack, personId, primaryOfficeId, span) {
  if (!personId || !Object.hasOwn(pack.people ?? {}, personId) || !span) return []
  const person = pack.people[personId]
  const rawFrom = span.from ?? span.start?.year ?? span.end?.year ?? null
  const rawTo = span.to
    ?? span.end?.year
    ?? (span.start
      ? (span.start.year >= 1920
          ? new Date().getUTCFullYear()
          : (person?.died?.year ?? span.start.year + LONGEST_OPEN_TERM))
      : rawFrom)
  if (!Number.isSafeInteger(rawFrom) || !Number.isSafeInteger(rawTo)) return []
  const spanFrom = Math.min(rawFrom, rawTo)
  const spanTo = Math.max(rawFrom, rawTo)

  const primaryResolved = primaryOfficeId ? resolveTrack(pack, primaryOfficeId) : null
  const primaryTrackId = primaryResolved?.id ?? (primaryOfficeId ? resolveCanonicalOfficeId(pack, primaryOfficeId) : null)
  const { tracksById } = trackRegistry(pack)

  const candidateTrackIds = new Set()
  for (const tenure of pack.tenures ?? []) {
    if (tenure.person !== personId || startYear(tenure) === null) continue
    if (!Object.hasOwn(pack.offices ?? {}, tenure.office)) continue
    if (isSubordinateOffice(pack.offices[tenure.office])) continue
    const trackId = resolveTrackIdForTenure(pack, tenure)
    if (!trackId || trackId === primaryTrackId) continue
    candidateTrackIds.add(trackId)
  }

  const queries = []
  for (const trackId of candidateTrackIds) {
    const resolved = resolveTrack(pack, trackId)
    if (!resolved) continue
    if (isSubordinateOffice(pack.offices[resolved.id]) || CO_OFFICE_RE.test(resolved.label)) continue

    const overlapping = []
    for (let index = 0; index < resolved.dated.length; index += 1) {
      const tenure = resolved.dated[index]
      if (tenure.person !== personId) continue
      const years = heldYears(pack, resolved.dated, index)
      if (!years) continue
      if (years.start <= spanTo && years.end >= spanFrom) {
        overlapping.push({ tenure, years })
      }
    }
    if (overlapping.length === 0) continue

    const realmBase = personRealms(pack, personId, resolved.id)
    if (!realmBase || realmBase.wikidataIds.length === 0) continue

    const earliestStartYear = minBy(overlapping, (item) => item.years.start)
    const latestEndYear = maxBy(overlapping, (item) => item.years.end)
    const overlapFrom = Math.max(spanFrom, earliestStartYear)
    const overlapTo = Math.min(spanTo, latestEndYear)
    if (overlapFrom > overlapTo) continue

    const startDates = overlapping.map((item) => item.tenure.start).filter(Boolean).sort((a, b) => a.year - b.year)
    const endDates = overlapping.map((item) => item.tenure.end).filter(Boolean).sort((a, b) => a.year - b.year)
    const latestOverlappingStart = maxBy(overlapping, (entry) => entry.years.start)
    const hasOpenLatest = overlapping.some(
      (item) => item.tenure.start && !item.tenure.end && item.years.start === latestOverlappingStart,
    )
    const start = startDates[0]
    const end = hasOpenLatest ? undefined : endDates.at(-1)
    const hasExplicitEnd = Boolean(end)
    const onlyHeldAs = overlapping.every((item) => Boolean(item.tenure.heldAs))
    const isCurated = Boolean(tracksById.get(resolved.id)?.curated)
    const isHead = isCurated || Object.values(effectiveRealmsOf(pack, resolved.id)).some((kind) => kind !== 'applies-to-jurisdiction')
    const queryYear = Math.round((overlapFrom + overlapTo) / 2)

    queries.push({
      officeId: resolved.id,
      officeLabel: resolved.label,
      ...(start ? { start } : {}),
      ...(end ? { end } : {}),
      from: overlapFrom,
      to: overlapTo,
      year: queryYear,
      realm: realmBase.realm,
      wikidataIds: realmBase.wikidataIds,
      fallbackNames: buildRealmFallbackNames(pack, realmBase.wikidataIds, realmBase.realm, resolved.label),
      _rank: {
        hasExplicitEnd,
        onlyHeldAs,
        isHead,
        overlapSpan: overlapTo - overlapFrom,
        holders: resolved.total,
      },
    })
  }

  return queries
    .sort((left, right) => (
      Number(right._rank.hasExplicitEnd) - Number(left._rank.hasExplicitEnd)
      || Number(left._rank.onlyHeldAs) - Number(right._rank.onlyHeldAs)
      || Number(right._rank.isHead) - Number(left._rank.isHead)
      || right._rank.overlapSpan - left._rank.overlapSpan
      || right._rank.holders - left._rank.holders
      || left.officeId.localeCompare(right.officeId)
    ))
    .map(({ _rank, ...query }) => query)
}

/**
 * Pure pack-side ReignContext assembly for Atlas Reign Mode: unified stitched reign span & titles,
 * biographical places, normalized primaryHouse, predecessor/successor across the stitched track,
 * constitutional regime links, and era-prioritized realm query for WorldAtlasService.
 */
export function reignContext(pack, personId, officeId = '') {
  if (!personId || !Object.hasOwn(pack.people ?? {}, personId)) return null
  let resolved = officeId ? resolveTrack(pack, officeId) : null
  // Verify the person actually appears on the requested track; otherwise pick their primary office.
  const onTrack = (track) => Boolean(track && (
    track.dated.some((tenure) => tenure.person === personId)
    || track.undated.some((tenure) => tenure.person === personId)
  ))
  if (!onTrack(resolved)) {
    const primaryOfficeId = pickPrimaryOfficeForPerson(pack, personId)
    resolved = primaryOfficeId ? resolveTrack(pack, primaryOfficeId) : null
  }
  if (!resolved) return null

  const person = pack.people[personId]
  const impossible = isImpossibleLife(person.born, person.died)
  const primaryHouse = primaryHouseOf(pack, personId)
  const birthplace = resolvePlace(pack, person.birthplace)
  const deathplace = resolvePlace(pack, person.deathplace)
  const sex = normalizeLineageSex(person.sex)

  const datedMatches = resolved.dated
    .map((tenure, index) => ({ tenure, index }))
    .filter(({ tenure }) => tenure.person === personId)

  // Pick the longest dated reign on this track when a ruler had multiple non-contiguous terms.
  const activeMatch = datedMatches.length > 0
    ? datedMatches.reduce((best, candidate) => {
        const span = (item) => (item.tenure.end?.year ?? startYear(item.tenure)) - startYear(item.tenure)
        return span(candidate) > span(best) ? candidate : best
      }, datedMatches[0])
    : null
  const undatedMatch = !activeMatch ? resolved.undated.find((tenure) => tenure.person === personId) ?? null : null
  const activeTenure = activeMatch?.tenure ?? undatedMatch
  if (!activeTenure) return null

  const start = activeTenure.start
  const end = activeTenure.end
  const midpoint = start && end
    ? Math.round((start.year + end.year) / 2)
    : (start?.year ?? end?.year ?? null)

  const titles = activeTenure.titles && activeTenure.titles.length > 0
    ? activeTenure.titles
    : [{
        officeId: activeTenure.sourceOffice ?? activeTenure.office,
        label: pack.offices[activeTenure.sourceOffice ?? activeTenure.office]?.label ?? resolved.label,
        ...(start ? { start } : {}),
        ...(end ? { end } : {}),
      }]

  // Predecessor and successor on the stitched track.
  let before = null
  let after = null
  if (activeMatch) {
    const { index } = activeMatch
    const findByPerson = (targetId, direction) => {
      if (!targetId || targetId === personId) return null
      // Prefer the entry nearest in the expected chronological direction.
      const matches = resolved.dated.filter((tenure) => tenure.person === targetId)
      if (matches.length === 0) return null
      if (direction === 'before') {
        const earlier = matches.filter((tenure) => startYear(tenure) <= startYear(activeTenure))
        return (earlier.at(-1) ?? matches[0])
      }
      const later = matches.filter((tenure) => startYear(tenure) >= startYear(activeTenure))
      return (later[0] ?? matches.at(-1))
    }

    const explicitBefore = findByPerson(activeTenure.replaces, 'before')
    const explicitAfter = findByPerson(activeTenure.replacedBy, 'after')

    let positionalBefore = null
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      if (resolved.dated[cursor].person !== personId) {
        positionalBefore = resolved.dated[cursor]
        break
      }
    }
    let positionalAfter = null
    for (let cursor = index + 1; cursor < resolved.dated.length; cursor += 1) {
      if (resolved.dated[cursor].person !== personId) {
        positionalAfter = resolved.dated[cursor]
        break
      }
    }

    before = neighborFromTenure(pack, explicitBefore ?? positionalBefore)
    after = neighborFromTenure(pack, explicitAfter ?? positionalAfter)
  }

  const realmQuery = personRealmQuery(pack, personId, resolved.id)
  const concurrentSpan = start || end
    ? { ...(start ? { start } : {}), ...(end ? { end } : {}) }
    : realmQuery
      ? { from: realmQuery.from, to: realmQuery.to }
      : null
  const concurrentRealmQueries = concurrentSpan
    ? personConcurrentRealms(pack, personId, resolved.id, concurrentSpan)
    : []

  return {
    person: {
      id: personId,
      label: person.label,
      ...(sex ? { sex } : {}),
      ...(person.summary ? { summary: person.summary } : {}),
      ...(person.referenceUrl ? { referenceUrl: person.referenceUrl } : {}),
      ...(person.born && !impossible ? { born: person.born } : {}),
      ...(person.died && !impossible ? { died: person.died } : {}),
      houses: (person.houses ?? []).map((house) => ({ id: house, label: pack.houses[house].label })),
      ...(primaryHouse ? { primaryHouse } : {}),
      birthplace,
      deathplace,
      ...(person.enwiki ? { enwiki: person.enwiki } : {}),
    },
    office: {
      id: resolved.id,
      label: resolved.label,
      stitched: resolved.stitched,
      ...(resolved.precededBy ? { precededBy: resolved.precededBy } : {}),
      ...(resolved.continuedBy ? { continuedBy: resolved.continuedBy } : {}),
    },
    reign: {
      ...(start ? { start } : {}),
      ...(end ? { end } : {}),
      midpoint,
      titles,
    },
    before,
    after,
    realmQuery,
    concurrentRealmQueries,
  }
}

// ---- All-holders macro skeleton for Dynasty Islands & Semantic Zoom -----------------------------

function formatBridgeYear(year, pack) {
  if (year === undefined || year === null) return ''
  if (typeof pack?.formatTick === 'function') return pack.formatTick(year)
  return year <= 0 ? `${1 - year} BCE` : String(year)
}

function slugHouseId(label) {
  const slug = String(label ?? 'independent')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('en-US')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
  return slug || 'independent'
}

function shortViaLabel(label) {
  if (!label) return ''
  const trimmed = label.trim()
  if (trimmed.length <= 24) return trimmed
  const comma = trimmed.indexOf(',')
  if (comma > 0 && comma <= 24) return trimmed.slice(0, comma).trim()
  return trimmed
}

function resolveCanonicalHouseId(pack, houseLabel, memberIds) {
  if (!houseLabel || houseLabel === 'Independent') return 'independent'
  const counts = new Map()
  let exactMatch = null
  for (const id of memberIds) {
    for (const hid of pack.people[id]?.houses ?? []) {
      const raw = pack.houses[hid]?.label
      if (!raw) continue
      if (normalizeHouseLabel(raw) !== houseLabel) continue
      if (raw === houseLabel) exactMatch = hid
      counts.set(hid, (counts.get(hid) ?? 0) + 1)
    }
  }
  if (exactMatch) return exactMatch
  if (counts.size > 0) {
    return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))[0][0]
  }
  for (const [hid, house] of Object.entries(pack.houses ?? {})) {
    if (house?.label === houseLabel) return hid
  }
  return `house:${slugHouseId(houseLabel)}`
}

function pickTopRulers(memberIds, holderById, limit = 4) {
  const members = memberIds.map((id) => holderById.get(id)).filter(Boolean)
  if (members.length <= limit) {
    return members.map((holder) => ({
      id: holder.id,
      label: holder.label,
      ...(holder.start !== undefined ? { start: holder.start } : {}),
      ...(holder.end !== undefined ? { end: holder.end } : {}),
    }))
  }
  const dated = members.filter((holder) => holder.start !== undefined || holder.end !== undefined)
  const pool = dated.length > 0 ? dated : members
  const chosen = new Set([pool[0].id])
  const durationOf = (holder) => {
    if (holder.start !== undefined && holder.end !== undefined) return Math.max(0, holder.end - holder.start)
    if (holder.start !== undefined) return Math.max(0, (holder.died ?? new Date().getUTCFullYear()) - holder.start)
    return -1
  }
  const ranked = pool
    .slice(1)
    .sort((left, right) => durationOf(right) - durationOf(left) || (left.start ?? Infinity) - (right.start ?? Infinity) || left.id.localeCompare(right.id))
  for (const candidate of ranked) {
    if (chosen.size >= limit) break
    chosen.add(candidate.id)
  }
  return members
    .filter((holder) => chosen.has(holder.id))
    .map((holder) => ({
      id: holder.id,
      label: holder.label,
      ...(holder.start !== undefined ? { start: holder.start } : {}),
      ...(holder.end !== undefined ? { end: holder.end } : {}),
    }))
}

function formatMergedClusterLabel(houseLabels) {
  const unique = [...new Set(houseLabels.filter(Boolean))]
  if (unique.length === 0) return 'Independent'
  if (unique.length === 1) return unique[0]
  if (unique.length === 2) {
    const second = unique[0].startsWith('House of ') && unique[1].startsWith('House of ')
      ? unique[1].slice('House of '.length)
      : unique[1]
    return `${unique[0]} & ${second}`
  }
  return `${unique[0]} & ${unique.length - 1} houses`
}

function clusterSpan(memberIds, holderById, pack) {
  let startYear
  let endYear
  let latestStart = -Infinity
  let latestIsOngoing = false
  for (const id of memberIds) {
    const holder = holderById.get(id)
    if (!holder) continue
    const start = holder.start ?? holder.end
    const end = holder.end ?? holder.start
    if (start !== undefined) {
      startYear = startYear === undefined ? start : Math.min(startYear, start)
      if (start >= latestStart) {
        latestStart = start
        const person = pack.people[id]
        const customWorld = Boolean(pack.worldId && pack.worldId !== 'earth')
        latestIsOngoing = holder.start !== undefined && holder.end === undefined && !person?.died && (customWorld || holder.start >= 1950)
      }
    }
    if (end !== undefined) {
      endYear = endYear === undefined ? end : Math.max(endYear, end)
    }
  }
  return {
    startYear,
    endYear: latestIsOngoing ? undefined : endYear,
    ongoing: latestIsOngoing,
  }
}

/**
 * Compact all-holders macro skeleton for an office (or stitched crown track): every dated and
 * undated holder with combined reigns, direct + 2-hop bridging kinship links among holders,
 * chronologically grouped Dynasty Islands, and historically grounded transition bridges.
 */
export function officeSkeleton(pack, officeId, range = {}) {
  const line = officeSuccession(pack, officeId, range)
  if (!line) return null

  const datedRaw = line.holders ?? []
  const undatedRaw = line.undatedHolders ?? []
  const datedSet = new Set(datedRaw.map((holder) => holder.id))

  // Deduplicate holders across multiple non-contiguous reigns, preserving chronological order.
  const holderById = new Map()
  const orderedIds = []
  for (const raw of [...datedRaw, ...undatedRaw]) {
    const person = pack.people[raw.id]
    if (!person) continue
    const impossible = isImpossibleLife(person.born, person.died)
    const normalizedHouses = [...new Set((raw.houses ?? []).map(normalizeHouseLabel).filter(Boolean))]
    const primaryHouse = raw.primaryHouse ?? normalizedHouses[0]
    const existing = holderById.get(raw.id)
    if (!existing) {
      orderedIds.push(raw.id)
      const entry = {
        id: raw.id,
        label: raw.label,
        ...(raw.start ? { start: raw.start.year } : {}),
        ...(raw.end ? { end: raw.end.year } : {}),
        ...(person.born && !impossible ? { born: person.born.year } : {}),
        ...(person.died && !impossible ? { died: person.died.year } : {}),
        ...(primaryHouse ? { primaryHouse } : {}),
        houses: normalizedHouses,
        ruled: true,
        _latestStart: raw.start?.year ?? -Infinity,
        _openLatest: Boolean(raw.start && !raw.end),
      }
      holderById.set(raw.id, entry)
    } else {
      if (raw.start && (existing.start === undefined || raw.start.year < existing.start)) {
        existing.start = raw.start.year
      }
      if (raw.start && raw.start.year >= existing._latestStart) {
        existing._latestStart = raw.start.year
        existing._openLatest = !raw.end
      }
      if (raw.end && (existing.end === undefined || raw.end.year > existing.end)) {
        existing.end = raw.end.year
      }
      if (existing._openLatest) delete existing.end
    }
  }

  const holders = orderedIds.map((id) => {
    const { _latestStart, _openLatest, ...clean } = holderById.get(id)
    return clean
  })
  const cleanHolderById = new Map(holders.map((holder) => [holder.id, holder]))
  const holderSet = new Set(orderedIds)
  const { parents, children, partners } = familyIndex(pack)

  // Direct parent-of & partner-of links among holders, plus 2-hop bridging links via non-holders.
  const links = []
  const directPairs = new Set()
  const pairId = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`)
  const seenParent = new Set()
  const seenPartner = new Set()

  for (const id of orderedIds) {
    for (const child of children.get(id) ?? []) {
      if (!holderSet.has(child) || child === id) continue
      const key = `${id}|${child}`
      if (seenParent.has(key)) continue
      seenParent.add(key)
      directPairs.add(pairId(id, child))
      links.push({ from: id, to: child, kind: 'parent-of' })
    }
    for (const partner of partners.get(id) ?? []) {
      if (!holderSet.has(partner) || partner === id) continue
      const key = pairId(id, partner)
      if (seenPartner.has(key)) continue
      seenPartner.add(key)
      directPairs.add(key)
      const [first, second] = id < partner ? [id, partner] : [partner, id]
      links.push({ from: first, to: second, kind: 'partner-of' })
    }
  }

  // Track which holders share a holder parent so we do not emit redundant 2-hop sibling bridges.
  const holderParentsOf = new Map()
  for (const id of orderedIds) {
    holderParentsOf.set(id, new Set((parents.get(id) ?? []).filter((parentId) => holderSet.has(parentId))))
  }
  const shareHolderParent = (a, b) => {
    const setA = holderParentsOf.get(a)
    const setB = holderParentsOf.get(b)
    if (!setA || !setB || setA.size === 0 || setB.size === 0) return false
    for (const parentId of setA) if (setB.has(parentId)) return true
    return false
  }

  const orderIndex = new Map(orderedIds.map((id, index) => [id, index]))
  // Best 2-hop bridge per unordered pair of holders, preserving structural relation for island bridges.
  // Priority: 1 grandparent->child->grandchild, 2 parent->child<->partner, 3 partner<->partner<->partner,
  // 4 partner<->parent->child, 5 shared non-holder parent.
  const twoHopBest = new Map()
  const recordTwoHop = (from, to, midId, category, priority) => {
    if (from === to || directPairs.has(pairId(from, to))) return
    const key = pairId(from, to)
    const existing = twoHopBest.get(key)
    if (existing && (existing.priority < priority || (existing.priority === priority && existing.midId <= midId))) return
    twoHopBest.set(key, {
      from,
      to,
      midId,
      midLabel: pack.people[midId]?.label ?? midId,
      category,
      priority,
    })
  }

  for (const a of orderedIds) {
    // a -> mid (child) -> b (grandchild) OR b (partner of mid)
    for (const mid of children.get(a) ?? []) {
      if (holderSet.has(mid) || !Object.hasOwn(pack.people, mid)) continue
      for (const b of children.get(mid) ?? []) {
        if (holderSet.has(b) && b !== a) recordTwoHop(a, b, mid, 'grandchild', 1)
      }
      for (const b of partners.get(mid) ?? []) {
        if (holderSet.has(b) && b !== a) recordTwoHop(a, b, mid, 'in-law', 2)
      }
    }
    // a <-> mid (partner) <-> b (partner) OR -> b (child)
    for (const mid of partners.get(a) ?? []) {
      if (holderSet.has(mid) || !Object.hasOwn(pack.people, mid)) continue
      for (const b of partners.get(mid) ?? []) {
        if (!holderSet.has(b) || b === a) continue
        const [earlier, later] = (orderIndex.get(a) ?? 0) <= (orderIndex.get(b) ?? 0) ? [a, b] : [b, a]
        recordTwoHop(earlier, later, mid, 'remarriage', 3)
      }
      for (const b of children.get(mid) ?? []) {
        if (holderSet.has(b) && b !== a) recordTwoHop(a, b, mid, 'step', 4)
      }
    }
    // mid (parent) -> a AND mid -> b (half-siblings without a shared holder parent)
    for (const mid of parents.get(a) ?? []) {
      if (holderSet.has(mid) || !Object.hasOwn(pack.people, mid)) continue
      for (const b of children.get(mid) ?? []) {
        if (!holderSet.has(b) || b === a || shareHolderParent(a, b)) continue
        const [earlier, later] = (orderIndex.get(a) ?? 0) <= (orderIndex.get(b) ?? 0) ? [a, b] : [b, a]
        recordTwoHop(earlier, later, mid, 'shared-parent', 5)
      }
    }
  }

  for (const bridge of [...twoHopBest.values()].sort((left, right) => (
    (orderIndex.get(left.from) ?? 0) - (orderIndex.get(right.from) ?? 0)
    || (orderIndex.get(left.to) ?? 0) - (orderIndex.get(right.to) ?? 0)
  ))) {
    links.push({ from: bridge.from, to: bridge.to, kind: 'bridge', bridgeName: bridge.midLabel })
  }

  // ---- Chronological Dynasty Island grouping ---------------------------------------------------
  const houseKeyOf = (holder) => holder.primaryHouse ?? holder.houses[0] ?? 'Independent'
  const datedHolders = holders.filter((holder) => datedSet.has(holder.id))
  const undatedHolders = holders.filter((holder) => !datedSet.has(holder.id))

  const baseList = datedHolders.length > 0 ? datedHolders : undatedHolders
  const indepCount = baseList.filter((holder) => houseKeyOf(holder) === 'Independent').length
  const predominantlyIndependent = baseList.length > 0 && (indepCount / baseList.length) >= 0.5

  // Step 1: initial consecutive runs by normalized house label.
  let clusters = []
  for (const holder of baseList) {
    const house = houseKeyOf(holder)
    const prev = clusters.at(-1)
    if (prev && prev.primaryHouse === house) {
      prev.memberIds.push(holder.id)
    } else {
      clusters.push({
        primaryHouse: house,
        houses: [house],
        memberIds: [holder.id],
      })
    }
  }

  // Step 2: consolidate interleaved returns of the same non-Independent dynasty.
  if (clusters.length > 1) {
    let changed = true
    while (changed) {
      changed = false
      for (let i = 0; i < clusters.length; i += 1) {
        const house = clusters[i].primaryHouse
        if (house === 'Independent') continue
        for (let j = i + 1; j < clusters.length; j += 1) {
          if (clusters[j].primaryHouse !== house) continue
          const intervening = j - i - 1
          const spanI = clusterSpan(clusters[i].memberIds, cleanHolderById, pack)
          const spanJ = clusterSpan(clusters[j].memberIds, cleanHolderById, pack)
          const gap = spanI.endYear !== undefined && spanJ.startYear !== undefined
            ? spanJ.startYear - spanI.endYear
            : Infinity
          if (intervening <= 2 || gap <= 60) {
            appendAll(clusters[i].memberIds, clusters[j].memberIds)
            clusters.splice(j, 1)
            changed = true
            break
          }
        }
        if (changed) break
      }
    }
  }

  // Step 3: handle predominantly Independent offices (Presidents, Popes) vs dynastic offices.
  if (predominantlyIndependent) {
    // Repeatedly absorb isolated 1-holder family runs into adjacent Independent runs, merging
    // adjacent Independent runs so non-dynastic offices never splinter into 1-person slivers.
    let absorbing = true
    while (absorbing) {
      absorbing = false
      const nextClusters = []
      for (let index = 0; index < clusters.length; index += 1) {
        const current = clusters[index]
        const prev = nextClusters.at(-1)
        const next = clusters[index + 1]
        if (current.primaryHouse !== 'Independent' && current.memberIds.length === 1) {
          if (prev?.primaryHouse === 'Independent') {
            appendAll(prev.memberIds, current.memberIds)
            absorbing = true
            continue
          }
          if (next?.primaryHouse === 'Independent') {
            prependAll(next.memberIds, current.memberIds)
            absorbing = true
            continue
          }
        }
        if (prev && prev.primaryHouse === 'Independent' && current.primaryHouse === 'Independent') {
          appendAll(prev.memberIds, current.memberIds)
          absorbing = true
        } else {
          nextClusters.push(current)
        }
      }
      clusters = nextClusters
    }

    // Split overly large Independent clusters into balanced chronological era islands.
    const chunked = []
    for (const cluster of clusters) {
      if (cluster.primaryHouse === 'Independent' && cluster.memberIds.length > 15) {
        const total = cluster.memberIds.length
        const numChunks = Math.min(10, Math.max(2, Math.ceil(total / 12)))
        const chunkSize = Math.ceil(total / numChunks)
        for (let offset = 0; offset < total; offset += chunkSize) {
          const slice = cluster.memberIds.slice(offset, offset + chunkSize)
          const span = clusterSpan(slice, cleanHolderById, pack)
          const spanLabel = span.startYear !== undefined
            ? (span.ongoing
                ? `${formatBridgeYear(span.startYear, pack)}–present`
                : span.endYear !== undefined && span.endYear !== span.startYear
                  ? `${formatBridgeYear(span.startYear, pack)}–${formatBridgeYear(span.endYear, pack)}`
                  : formatBridgeYear(span.startYear, pack))
            : null
          chunked.push({
            primaryHouse: 'Independent',
            houses: ['Independent'],
            labelOverride: spanLabel ? `Independent · ${spanLabel}` : 'Independent',
            memberIds: slice,
          })
        }
      } else {
        chunked.push(cluster)
      }
    }
    clusters = chunked
  } else {
    // Dynastic office: merge consecutive 1-ruler runs (e.g. Kalmar transitional monarchs 1388–1450).
    const grouped = []
    let cursor = 0
    while (cursor < clusters.length) {
      if (clusters[cursor].memberIds.length === 1 && cursor + 1 < clusters.length && clusters[cursor + 1].memberIds.length === 1) {
        let end = cursor + 1
        while (end < clusters.length && clusters[end].memberIds.length === 1 && end - cursor < 6) end += 1
        const streak = clusters.slice(cursor, end)
        grouped.push({
          primaryHouse: streak[0].primaryHouse,
          houses: streak.flatMap((entry) => entry.houses),
          memberIds: streak.flatMap((entry) => entry.memberIds),
        })
        cursor = end
      } else {
        grouped.push(clusters[cursor])
        cursor += 1
      }
    }
    clusters = grouped

    // Absorb any remaining isolated 1-ruler transitional island when the line already has many islands.
    const directlyConnected = (idsA, idsB) => {
      for (const a of idsA) {
        for (const b of idsB) {
          if (directPairs.has(pairId(a, b))) return true
        }
      }
      return false
    }
    let idx = 0
    while (idx < clusters.length && clusters.length > 7) {
      const current = clusters[idx]
      if (current.memberIds.length !== 1) {
        idx += 1
        continue
      }
      const prev = idx > 0 ? clusters[idx - 1] : null
      const next = idx + 1 < clusters.length ? clusters[idx + 1] : null
      if (!prev && !next) {
        idx += 1
        continue
      }
      let target = null
      const linkedPrev = prev ? directlyConnected(prev.memberIds, current.memberIds) : false
      const linkedNext = next ? directlyConnected(current.memberIds, next.memberIds) : false
      if (linkedPrev && !linkedNext) target = prev
      else if (linkedNext && !linkedPrev) target = next
      else if (prev && next) {
        const curSpan = clusterSpan(current.memberIds, cleanHolderById, pack)
        const prevSpan = clusterSpan(prev.memberIds, cleanHolderById, pack)
        const nextSpan = clusterSpan(next.memberIds, cleanHolderById, pack)
        const gapPrev = curSpan.startYear !== undefined && prevSpan.endYear !== undefined ? Math.abs(curSpan.startYear - prevSpan.endYear) : Infinity
        const gapNext = curSpan.endYear !== undefined && nextSpan.startYear !== undefined ? Math.abs(nextSpan.startYear - curSpan.endYear) : Infinity
        if (gapNext < gapPrev) target = next
        else if (gapPrev < gapNext) target = prev
        else target = next.memberIds.length <= prev.memberIds.length ? next : prev
      } else {
        target = prev ?? next
      }
      if (target === prev) {
        appendAll(prev.memberIds, current.memberIds)
      } else {
        prependAll(next.memberIds, current.memberIds)
      }
      clusters.splice(idx, 1)
    }
  }

  // Step 4: attach undated holders (when dated holders existed) by matching house or direct kin,
  // or place remaining unmatched undated holders into a trailing undated island.
  let undatedIslandCluster = null
  if (datedHolders.length > 0 && undatedHolders.length > 0) {
    const leftoverUndated = []
    for (const holder of undatedHolders) {
      const house = houseKeyOf(holder)
      let matched = house !== 'Independent'
        ? clusters.find((cluster) => cluster.primaryHouse === house || cluster.houses.includes(house))
        : null
      if (!matched) {
        matched = clusters.find((cluster) => cluster.memberIds.some((memberId) => directPairs.has(pairId(holder.id, memberId))))
      }
      if (matched) matched.memberIds.push(holder.id)
      else leftoverUndated.push(holder.id)
    }
    if (leftoverUndated.length > 0) {
      undatedIslandCluster = {
        primaryHouse: 'Undated',
        houses: ['Undated'],
        labelOverride: 'Undated holders',
        memberIds: leftoverUndated,
        undated: true,
      }
    }
  }

  // Finalize DynastyIsland records.
  const allClusters = undatedIslandCluster ? [...clusters, undatedIslandCluster] : clusters
  const islands = allClusters.map((cluster, index) => {
    const label = cluster.labelOverride ?? formatMergedClusterLabel(cluster.houses)
    const houseId = cluster.undated
      ? 'undated'
      : resolveCanonicalHouseId(pack, cluster.primaryHouse, cluster.memberIds)
    const span = cluster.undated ? { startYear: undefined, endYear: undefined, ongoing: false } : clusterSpan(cluster.memberIds, cleanHolderById, pack)
    const topRulers = pickTopRulers(cluster.memberIds, cleanHolderById, 4)
    return {
      id: `island-${index}`,
      houseId,
      label,
      ...(span.startYear !== undefined ? { startYear: span.startYear } : {}),
      ...(span.endYear !== undefined ? { endYear: span.endYear } : {}),
      ...(span.ongoing ? { ongoing: true } : {}),
      monarchCount: cluster.memberIds.length,
      topRulers,
      memberIds: cluster.memberIds,
    }
  })

  // ---- Historically grounded transition bridges between consecutive dated islands --------------
  const isMonarchicOffice = MONARCHIC_TITLE_RE.test(line.label)
  const datedIslandCount = undatedIslandCluster ? islands.length - 1 : islands.length
  const bridges = []

  const bestBridgeBetween = (fromIsland, toIsland) => {
    const fromSet = new Set(fromIsland.memberIds)
    const toSet = new Set(toIsland.memberIds)
    const toRank = new Map(toIsland.memberIds.map((id, i) => [id, i]))
    const fromRank = new Map(fromIsland.memberIds.map((id, i) => [id, fromIsland.memberIds.length - 1 - i]))
    let best = null
    const consider = (candidate) => {
      if (
        !best
        || candidate.priority < best.priority
        || (candidate.priority === best.priority && candidate.score < best.score)
      ) {
        best = candidate
      }
    }

    // Check direct parent-of and partner-of edges.
    for (const a of fromIsland.memberIds) {
      for (const b of children.get(a) ?? []) {
        if (!toSet.has(b)) continue
        consider({
          priority: 1,
          score: (toRank.get(b) ?? 0) * 10 + (fromRank.get(a) ?? 0),
          kind: 'descent',
          fromPersonId: a,
          toPersonId: b,
        })
      }
      for (const b of partners.get(a) ?? []) {
        if (!toSet.has(b)) continue
        consider({
          priority: 3,
          score: (toRank.get(b) ?? 0) * 10 + (fromRank.get(a) ?? 0),
          kind: 'marriage',
          fromPersonId: a,
          toPersonId: b,
        })
      }
      for (const b of parents.get(a) ?? []) {
        if (!toSet.has(b)) continue
        consider({
          priority: 4,
          score: (toRank.get(b) ?? 0) * 10 + (fromRank.get(a) ?? 0),
          kind: 'maternal',
          fromPersonId: a,
          toPersonId: b,
        })
      }
    }

    // Check 2-hop bridges across the two islands.
    for (const hop of twoHopBest.values()) {
      const forward = fromSet.has(hop.from) && toSet.has(hop.to)
      const reverse = fromSet.has(hop.to) && toSet.has(hop.from)
      if (!forward && !reverse) continue
      const fromPersonId = forward ? hop.from : hop.to
      const toPersonId = forward ? hop.to : hop.from
      const fromHolder = cleanHolderById.get(fromPersonId)
      const toHolder = cleanHolderById.get(toPersonId)
      const midHouse = primaryHouseOf(pack, hop.midId)
      let kind = 'descent'
      let priority = 2
      if (hop.category === 'grandchild') {
        // Grandparent (house A) -> child (still house A, differs from house B) -> grandchild (house B):
        // cognatic / maternal-line union across houses; else cadet agnatic descent.
        const isCognatic = Boolean(midHouse && toHolder?.primaryHouse && midHouse !== toHolder.primaryHouse)
          || Boolean(midHouse && fromHolder?.primaryHouse && midHouse === fromHolder.primaryHouse && midHouse !== toHolder?.primaryHouse)
        kind = isCognatic ? 'maternal' : 'descent'
        priority = 2
      } else if (hop.category === 'in-law' || hop.category === 'remarriage' || hop.category === 'step') {
        kind = 'marriage'
        priority = 4
      } else if (hop.category === 'shared-parent') {
        kind = 'maternal'
        priority = 5
      }
      consider({
        priority,
        score: (toRank.get(toPersonId) ?? 0) * 10 + (fromRank.get(fromPersonId) ?? 0),
        kind,
        fromPersonId,
        toPersonId,
        viaPersonLabel: hop.midLabel,
      })
    }
    return best
  }

  for (let i = 0; i < datedIslandCount - 1; i += 1) {
    const fromIsland = islands[i]
    const toIsland = islands[i + 1]
    const found = bestBridgeBetween(fromIsland, toIsland)
    const year = toIsland.startYear ?? (found?.toPersonId ? cleanHolderById.get(found.toPersonId)?.start : undefined)
    const yearPrefix = year !== undefined ? `${formatBridgeYear(year, pack)} · ` : ''
    let kind
    let phrase
    if (found) {
      kind = found.kind
      const via = found.viaPersonLabel ? ` (${shortViaLabel(found.viaPersonLabel)})` : ''
      if (kind === 'maternal') phrase = `Maternal union${via}`
      else if (kind === 'marriage') phrase = `Marriage${via}`
      else phrase = `Descent${via}`
    } else if (!isMonarchicOffice) {
      kind = 'elected'
      phrase = 'Elected'
    } else {
      kind = 'succession'
      phrase = 'Succession'
    }
    bridges.push({
      id: `bridge-${i}`,
      fromIslandId: fromIsland.id,
      toIslandId: toIsland.id,
      ...(year !== undefined ? { year } : {}),
      kind,
      label: `${yearPrefix}${phrase}`,
      ...(found?.fromPersonId ? { fromPersonId: found.fromPersonId } : {}),
      ...(found?.toPersonId ? { toPersonId: found.toPersonId } : {}),
      ...(found?.viaPersonLabel ? { viaPersonLabel: found.viaPersonLabel } : {}),
    })
  }

  return {
    office: {
      id: line.id,
      label: line.label,
      total: holders.length,
    },
    holders,
    links,
    islands,
    bridges,
  }
}
