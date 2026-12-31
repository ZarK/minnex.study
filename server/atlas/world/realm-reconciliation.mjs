// Realm reconciliation: what each Cliopatria border record is, under which name and Wikidata
// id, checked against two independent sources instead of trusted as published.
//
// Sources and their roles:
// - Cliopatria (CC BY 4.0) draws the borders and gives each record a name, years, a Wikipedia
//   article and a Wikidata id. Its borders are kept; its identities and names are checked.
// - Wikidata (CC0, pinned per revision) says what an id is (a state, or a person), its English
//   article and name, and when the state began and ended.
// - OpenHistoricalMap (CC0, pinned snapshot) independently draws dated country borders with
//   their own Wikidata ids, so it can say which realm held a place in a year.
//
// The rules, applied to every realm record (union overlays keep the source's naming):
// 1. An id is trusted when Wikidata says it is not a person and its English article is the
//    record's own Wikipedia article; where either lacks an article, when its name is the
//    record's name and it is a state.
// 2. An untrusted id is replaced by the Wikidata item of the record's own English article (when
//    it can name a realm and its lifetime overlaps the record's years), else the id
//    OpenHistoricalMap gives a realm of the same name at the same place and years, else the one
//    Wikidata state of the record's name whose lifetime overlaps its years. With none, the
//    record has no id and is known by its name. Rules 1 and 2 never accept a person, nor a
//    stretch of land (an island, a region) for a realm.
// 3. A record whose middle year falls after its realm's Wikidata end is checked with
//    OpenHistoricalMap at the same place and year: when it shows another realm there that existed
//    then, holds most of the record, and lies at least a fifth inside it (a successor, not a
//    neighbour that swallows a small realm), the record takes that realm's name and id. A realm
//    still alive is never renamed, so a vassal never takes its overlord's name; a record before its
//    realm began keeps its name and says so, since only a predecessor could be named there. (Cliopatria's "Denmark-Norway" of 1815–1940 is
//    Denmark there; its "Kingdom of Great Britain" of 1800–1819 is the United Kingdom). A record
//    wholly outside the lifetime (beyond a tolerance) that OpenHistoricalMap does not settle stays
//    and says so: disputed when it shows the same realm, unconfirmed when it shows nothing.
//    Groupings the source names in parentheses ("(Spanish Empire)") keep its naming.
//    A small piece the source still draws for a realm (a one-year fragment) takes the same name
//    its other records took when OpenHistoricalMap shows that same realm there, even though the
//    piece holds too little of the successor to pass the share test on its own.
// 4. A record whose Wikidata item is a ruling family rather than a state (the source draws the
//    House of Oldenburg over Norway and Sweden in 1450–58, and the Jagiellonians over Poland and
//    Lithuania) is shown as the realm it ruled: the union or realm the source says it is part of
//    ("(Kalmar Union)") when the family's lands are most of what that union draws (so never the
//    Holy Roman Empire for the Habsburgs' Austria), else the realm OpenHistoricalMap shows on the same lands (at least half
//    of it inside them, so never an overlord around them: the Tughlaqs are the Delhi Sultanate,
//    the Habsburgs of 1260–1458 are not the Holy Roman Empire); with neither it keeps its name and
//    says it is a ruling family. Only records named as a family count ("House of …", "… Dynasty"). Dynasties Wikidata also records as states (the Han, the
//    Tang) are states and stay as they are.
// 5. All records of one source realm in one unbroken run of years share one identity: the one
//    most of its years resolved to, for records that resolved to none or to an unconfirmed other
//    (the Old Kingdom of Norway's first years fall before the start Wikidata gives Norway).
// 6. A realm's identity is its final trusted id, else its name; renamed records are one realm by
//    their new name, since OpenHistoricalMap can give one state's eras different ids (Denmark of
//    1814–64 and of 1864 on).
//
// Kept dependency-free and pure: the caller supplies the records, the Wikidata facts and a
// function that answers "which OpenHistoricalMap realms hold this point in this year".

import { maxBy, maxNumber, minNumber } from '../../array-safe.mjs'

export const REALM_RECONCILIATION_VERSION = 6
// Wikidata classes of a ruling family: a dynasty, a noble family, a royal house.
const RULING_FAMILY_CLASSES = new Set(['Q164950', 'Q13417114', 'Q2061186', 'Q4164871'])
// A record name that names a family: "House of Habsburg", "Tughlaq Dynasty", "Nguyễn lords",
// "Tulunids". A state named for its dynasty ("Seleucid Empire") is a state whatever item it carries.
const FAMILY_NAME = /(^house of |\bdynast(y|ies)\b|\blords\b|\bclan\b|ids$)/i
// Share of OpenHistoricalMap's realm that must lie inside a ruling family's lands before the
// family is shown as that realm: the same lands, not an overlord around them.
const SAME_LANDS_SHARE = 0.5
// A union the source draws as at most this many parts, itself and the family ruling it.
const UNION_MEMBERS = 2
// Years between two records of one source realm that still make one unbroken run.
const RUN_GAP_YEARS = 30
// Years a record may lie beyond its realm's Wikidata lifetime before it is questioned: sources
// date foundings and ends by different events, and borders are drawn in snapshots.
export const LIFETIME_TOLERANCE_YEARS = 15
// Share of a record's sample points OpenHistoricalMap must agree on before its answer counts.
const OHM_MAJORITY = 0.5
// Share of a successor's own sample points that must lie inside the record it renames.
const SUCCESSOR_INSIDE_SHARE = 0.2

const PARENTHESES = /\([^)]*\)/g
const WIKI_SUFFIX = /_/g

// "Danmark-Norge", "Denmark–Norway" and "Denmark_Norway" compare equal; accents and
// parenthetical notes ("Roman Republic (1798–1799)") are kept apart only by their words.
export function normalizeRealmName(value) {
  return String(value ?? '')
    .replace(WIKI_SUFFIX, ' ')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function bareName(value) {
  return normalizeRealmName(String(value ?? '').replace(PARENTHESES, ' '))
}

// Wikidata writes years as given: "-0509-…" is 509 BCE. The atlas's internal calendar has a
// year 0 for 1 BCE, so a negative year n becomes n + 1.
export function wikidataInternalYear(time) {
  const match = /^([+-])(\d+)-/.exec(String(time ?? ''))
  if (!match) return null
  const year = Number(match[2])
  return match[1] === '-' ? 1 - year : year
}

// The years an item gives for itself: its earliest inception to its latest dissolution; either
// end is null when Wikidata does not say.
export function wikidataLifetime(entity) {
  const starts = (entity?.inception ?? []).map((value) => wikidataInternalYear(value.time)).filter((year) => year !== null)
  const ends = (entity?.dissolved ?? []).map((value) => wikidataInternalYear(value.time)).filter((year) => year !== null)
  return {
    start: starts.length ? minNumber(starts) : null,
    end: ends.length ? maxNumber(ends) : null,
  }
}

function overlapsLifetime(lifetime, from, to, tolerance = LIFETIME_TOLERANCE_YEARS) {
  if (lifetime.start !== null && to < lifetime.start - tolerance) return false
  if (lifetime.end !== null && from > lifetime.end + tolerance) return false
  return true
}

// Items that are places on the land rather than realms: an island, a continent, a region, a
// peninsula, an archipelago, a river, an estuary. The source sometimes links one ("Great Britain"
// for the kingdom, "Río de la Plata" for the United Provinces).
const GEOGRAPHIC_CLASSES = new Set(['Q23442', 'Q5107', 'Q82794', 'Q34763', 'Q33837', 'Q1620908', 'Q2221906', 'Q4022', 'Q47053'])
// Military wars, battles, conquests, campaigns, uprisings, and sieges (e.g. Q97357417 "Assyrian
// conquest of Egypt" or Q200485 "Norman Conquest"), which are events rather than sovereign realms.
export const CONFLICT_OR_EVENT_CLASSES = new Set(['Q198', 'Q178561', 'Q1361229', 'Q645883', 'Q180684', 'Q831663', 'Q1190554', 'Q124734', 'Q188055'])
// Wikimedia disambiguation pages (Q4167410), Wikimedia list articles (Q13406463), and "history of X"
// historiographical overview pages (Q17524420, Q63313685).
const NON_REALM_META_CLASSES = new Set(['Q4167410', 'Q13406463', 'Q17524420', 'Q63313685'])
// Ethnic-group / population items (Q41710, Q4204501, Q33829) that Cliopatria sometimes links instead
// of the corresponding historical polity ("Hittites" Q5406 -> "Hittite Empire" Q11767; "Sabaeans" -> "Saba").
const ETHNIC_GROUP_CLASSES = new Set(['Q41710', 'Q4204501', 'Q33829'])
const DYNASTY_POLITY_CLASSES = new Set(['Q164950', 'Q11876947', 'Q13417114', 'Q2061186'])

function isGeographicPlace(entity) {
  return !entity.isPolity && (entity.instanceOf ?? []).some((cls) => GEOGRAPHIC_CLASSES.has(cls))
}

function isNonRealmEventOrMeta(entity) {
  return !entity.isPolity && (entity.instanceOf ?? []).some((cls) => CONFLICT_OR_EVENT_CLASSES.has(cls) || NON_REALM_META_CLASSES.has(cls))
}

function isEthnicPeopleOnly(entity) {
  return Boolean(entity)
    && !entity.isPolity
    && !(entity.instanceOf ?? []).some((cls) => DYNASTY_POLITY_CLASSES.has(cls))
    && (entity.instanceOf ?? []).some((cls) => ETHNIC_GROUP_CLASSES.has(cls))
}

function isTruePolityOrDynasty(entity) {
  return Boolean(entity)
    && canNameRealm(entity)
    && (Boolean(entity.isPolity) || (entity.instanceOf ?? []).some((cls) => DYNASTY_POLITY_CLASSES.has(cls)))
}

function derivedPolityStemNames(rawName) {
  const clean = String(rawName ?? '').replace(PARENTHESES, ' ').trim()
  if (!clean) return []
  const out = new Set()
  const stripped = clean
    .replace(/\s+(?:city-states|states|kingdoms|tribes|colonies|confederacy|dynasty|empire|kingdom|civilization)$/iu, '')
    .trim()
  if (stripped && stripped !== clean) {
    out.add(bareName(stripped))
    out.add(bareName(`${stripped} Empire`))
    out.add(bareName(`Kingdom of ${stripped}`))
    if (/ian$/iu.test(stripped) && stripped.length >= 6) {
      out.add(bareName(stripped.slice(0, -3)))
      out.add(bareName(`${stripped.slice(0, -3)}a`))
    } else if (/an$/iu.test(stripped) && stripped.length >= 5) {
      out.add(bareName(stripped.slice(0, -2)))
      out.add(bareName(`${stripped.slice(0, -2)}a`))
    }
  }
  if (/s$/iu.test(clean) && !/\s/u.test(clean) && clean.length >= 5) {
    const sing = clean.slice(0, -1)
    out.add(bareName(`${sing} Empire`))
    out.add(bareName(`${sing} Kingdom`))
    out.add(bareName(`Kingdom of ${sing}`))
    if (/eans$/iu.test(clean)) {
      const root = clean.slice(0, -4)
      out.add(bareName(root))
      out.add(bareName(`${root}a`))
      out.add(bareName(`Kingdom of ${root}a`))
    } else if (/ians$/iu.test(clean)) {
      const root = clean.slice(0, -4)
      out.add(bareName(root))
      out.add(bareName(`${root}ia`))
    }
  }
  out.delete(bareName(clean))
  return [...out].filter(Boolean)
}

// Year-precision Wikidata inception / dissolution bounds (precision >= 9, never century/millennium).
export function wikidataExactLifetime(entity) {
  const starts = (entity?.inception ?? [])
    .filter((value) => (value?.precision ?? 0) >= 9)
    .map((value) => wikidataInternalYear(value.time))
    .filter((year) => year !== null)
  const ends = (entity?.dissolved ?? [])
    .filter((value) => (value?.precision ?? 0) >= 9)
    .map((value) => wikidataInternalYear(value.time))
    .filter((year) => year !== null)
  return {
    start: starts.length ? minNumber(starts) : null,
    end: ends.length ? maxNumber(ends) : null,
  }
}

// An item that can name a realm: not a person, not a stretch of land, and not a war/disambiguation/meta article.
function canNameRealm(entity) {
  return Boolean(entity) && !entity.missing && !entity.isHuman && !isGeographicPlace(entity) && !isNonRealmEventOrMeta(entity)
}

// Whether a Wikidata item is the realm a record names (rule 1).
export function idFitsRecord(entity, record) {
  if (!canNameRealm(entity)) return false
  // Where both name an English article, the articles decide: Q175881 is named "Roman Republic"
  // but its article is the Roman Republic of 1798–99, not the ancient one.
  if (entity.enwiki && record.wikipediaSlug) return normalizeRealmName(entity.enwiki) === normalizeRealmName(record.wikipediaSlug)
  const names = [entity.label, ...(entity.aliases ?? [])].map(bareName)
  return Boolean(entity.isPolity) && names.includes(bareName(record.name))
}

// The Wikidata states indexed by their English article and by their names, for rule 2.
export function indexWikidataStates(entities) {
  const byArticle = new Map()
  const byName = new Map()
  const add = (map, key, entity) => {
    if (!key) return
    if (!map.has(key)) map.set(key, [])
    if (!map.get(key).includes(entity)) map.get(key).push(entity)
  }
  for (const entity of Object.values(entities)) {
    if (!canNameRealm(entity) || !entity.isPolity) continue
    if (entity.enwiki) add(byArticle, normalizeRealmName(entity.enwiki), entity)
    for (const name of [entity.label, ...(entity.aliases ?? [])]) add(byName, bareName(name), entity)
  }
  return { byArticle, byName }
}

// The area of a realm's borders in square degrees, measured as OpenHistoricalMap's areas are.
export function areaInSquareDegrees(geometry) {
  const polygons = geometry?.type === 'MultiPolygon' ? geometry.coordinates : geometry?.type === 'Polygon' ? [geometry.coordinates] : []
  return polygons.reduce((total, polygon) => total + ringArea(polygon[0]) - polygon.slice(1).reduce((holes, ring) => holes + ringArea(ring), 0), 0)
}

// The realm OpenHistoricalMap shows at most of a record's sample points in a year, with the
// share of points it covers; null when it shows no realm at enough of them.
function ohmMajority(ohmAt, points, year) {
  if (!ohmAt || points.length === 0) return null
  const votes = new Map()
  for (const [longitude, latitude] of points) {
    const seen = new Set()
    for (const boundary of ohmAt(longitude, latitude, year)) {
      const key = boundary.wikidataId ? `wikidata:${boundary.wikidataId}` : `name:${normalizeRealmName(boundary.nameEn || boundary.name)}`
      if (seen.has(key)) continue
      seen.add(key)
      const vote = votes.get(key) ?? { boundary, count: 0 }
      vote.count += 1
      votes.set(key, vote)
    }
  }
  const [best] = [...votes.values()].sort((left, right) => right.count - left.count || left.boundary.areaDegrees - right.boundary.areaDegrees)
  if (!best || best.count / points.length < OHM_MAJORITY) return { boundary: null, share: best ? best.count / points.length : 0 }
  return { boundary: best.boundary, share: best.count / points.length }
}

// The share of an OpenHistoricalMap realm's own sample points that fall inside a record's borders.
function insideShare(boundary, record) {
  const points = typeof boundary.points === 'function' ? boundary.points() : []
  if (!points.length || !record.polygons?.length) return 0
  return points.filter(([x, y]) => pointInPolygons(x, y, record.polygons)).length / points.length
}

function ohmNameMatches(boundary, record, entities) {
  const names = [boundary.name, boundary.nameEn, entities[boundary.wikidataId]?.label, entities[boundary.wikidataId]?.enwiki].filter(Boolean).map(bareName)
  return names.includes(bareName(record.name)) || (record.wikipediaSlug && names.includes(bareName(record.wikipediaSlug)))
}

// OpenHistoricalMap's own English name first: Wikidata's label can name an era of a state
// ("Unitary State" for Denmark of 1814–64) where the map names the state.
function englishName(entities, boundary) {
  const entity = boundary.wikidataId ? entities[boundary.wikidataId] : null
  return boundary.nameEn || entity?.label || boundary.name
}

/**
 * @param {object} input
 * @param {{ id: number, name: string, wikidataId: string|null, wikipediaSlug: string|null, from: number, to: number, type: string, points: [number, number][] }[]} input.records
 * @param {Record<string, object>} input.entities Wikidata facts by id (fetch-wikidata-realms.mjs)
 * @param {Record<string, string|null>} [input.articles] English article title → Wikidata id
 * @param {((longitude: number, latitude: number, year: number) => { wikidataId: string|null, name: string|null, nameEn: string|null, areaDegrees: number, points: () => [number, number][] }[]) | null} input.ohmAt
 *   points() gives sample points inside that OpenHistoricalMap realm; records carry polygons
 *   (GeoJSON MultiPolygon coordinates) to test them against.
 * @returns {Map<number, { displayName: string, wikidataId: string|null, identityKey: string, nameBasis: string, idBasis: string, ohm: string, caveats: string[] }>}
 */
export function reconcileRealms({ records, entities, ohmAt, articles = {} }) {
  const states = indexWikidataStates(entities)
  const articleIds = new Map(Object.entries(articles).filter(([, id]) => id).map(([title, id]) => [normalizeRealmName(title), id]))
  const results = new Map()
  // Records that would take a successor's name but for the share test, and the names each
  // source realm's records did take (rule 3's fragments).
  const fragments = []
  const renamedTo = new Map()
  const sourceKey = (record) => `${record.wikidataId ?? ''}\u0000${record.name}`
  // What OpenHistoricalMap showed at each record's places in its middle year (rule 4).
  const ohmByRecord = new Map()
  for (const record of records) {
    const caveats = []
    if (record.type === 'RELATION') {
      results.set(record.id, { displayName: record.name, wikidataId: null, identityKey: `name:${normalizeRealmName(record.name)}`, nameBasis: 'source', idBasis: 'none', ohm: 'not-checked', caveats })
      continue
    }
    const middle = Math.round((record.from + record.to) / 2)
    const ohm = ohmMajority(ohmAt, record.points, middle)
    ohmByRecord.set(record.id, ohm)

    // Rule 1.
    let wikidataId = null
    let idBasis = 'none'
    const sourceEntity = record.wikidataId ? entities[record.wikidataId] : null
    const adaptiveTolerance = Math.max(LIFETIME_TOLERANCE_YEARS, Math.min(60, Math.floor((record.to - record.from + 1) * 0.55)))
    // Upgrade ethnic-people / non-polity source items ("Hittites" Q5406, "history of Sumer" Q2345840,
    // "Sabaeans" Q940785) to their linked sovereign polity when Wikidata attests a matching polity in those years.
    const resolveLinkedPolity = (srcEnt) => {
      if (!srcEnt || isTruePolityOrDynasty(srcEnt)) return null
      const candidatePool = new Map()
      const fromGraphOrArticle = new Set()
      for (const linkedId of srcEnt.linkedPolities ?? []) {
        const target = entities[linkedId]
        if (isTruePolityOrDynasty(target)) {
          const tid = target.id ?? linkedId
          candidatePool.set(tid, target)
          fromGraphOrArticle.add(tid)
        }
      }
      for (const stem of [bareName(record.name), ...derivedPolityStemNames(record.name)]) {
        const artId = articleIds.get(stem)
        const artEnt = artId ? entities[artId] : null
        if (isTruePolityOrDynasty(artEnt)) {
          const tid = artEnt.id ?? artId
          candidatePool.set(tid, artEnt)
          fromGraphOrArticle.add(tid)
        }
        for (const target of states.byName.get(stem) ?? []) {
          if (isTruePolityOrDynasty(target) && !candidatePool.has(target.id)) candidatePool.set(target.id, target)
        }
      }
      const fitting = [...candidatePool.values()].filter((target) => {
        if (!overlapsLifetime(wikidataLifetime(target), record.from, record.to, adaptiveTolerance)) return false
        const tNames = [target.label, target.enwiki, ...(target.aliases ?? [])].filter(Boolean).map(bareName)
        const stems = [bareName(record.name), ...derivedPolityStemNames(record.name)]
        return stems.some((st) => st.length >= 3 && tNames.some((tn) => tn === st || tn.startsWith(`${st} `) || tn.endsWith(` ${st}`)))
      })
      const winner = fitting.length === 1
        ? fitting[0]
        : (fitting.filter((t) => t.isPolity).length === 1 ? fitting.find((t) => t.isPolity) : null)
      if (!winner) return null
      return { entity: winner, basis: fromGraphOrArticle.has(winner.id) ? 'wikidata-article' : 'wikidata-name' }
    }

    const upgradedPolity = sourceEntity && (isEthnicPeopleOnly(sourceEntity) || isNonRealmEventOrMeta(sourceEntity))
      ? resolveLinkedPolity(sourceEntity)
      : null
    if (upgradedPolity) {
      wikidataId = upgradedPolity.entity.id
      idBasis = upgradedPolity.basis
      caveats.push('source-id-does-not-match')
    } else if (sourceEntity && idFitsRecord(sourceEntity, record)) {
      wikidataId = sourceEntity.id ?? record.wikidataId
      idBasis = 'source-confirmed'
    } else if (record.wikidataId) {
      caveats.push(sourceEntity?.isHuman ? 'source-id-is-a-person' : 'source-id-does-not-match')
    }

    // Rule 2.
    if (!wikidataId && record.wikipediaSlug) {
      const articleId = articleIds.get(normalizeRealmName(record.wikipediaSlug))
      const articleEntity = articleId ? entities[articleId] : null
      if (canNameRealm(articleEntity) && overlapsLifetime(wikidataLifetime(articleEntity), record.from, record.to, adaptiveTolerance)) {
        wikidataId = articleEntity.id ?? articleId
        idBasis = 'wikidata-article'
      }
    }
    if (!wikidataId) {
      if (ohm?.boundary?.wikidataId && ohmNameMatches(ohm.boundary, record, entities)) {
        wikidataId = ohm.boundary.wikidataId
        idBasis = 'openhistoricalmap'
      } else if (record.wikipediaSlug) {
        const candidates = (states.byArticle.get(normalizeRealmName(record.wikipediaSlug)) ?? [])
          .filter((entity) => overlapsLifetime(wikidataLifetime(entity), record.from, record.to, adaptiveTolerance))
        if (candidates.length === 1) {
          wikidataId = candidates[0].id
          idBasis = 'wikidata-article'
        }
      }
    }
    if (!wikidataId) {
      const stems = [bareName(record.name), ...derivedPolityStemNames(record.name)]
      for (const stem of stems) {
        const named = (states.byName.get(stem) ?? [])
          .filter((entity) => overlapsLifetime(wikidataLifetime(entity), record.from, record.to, adaptiveTolerance))
        if (named.length === 1) {
          wikidataId = named[0].id
          idBasis = 'wikidata-name'
          break
        }
      }
    }

    // Rule 3.
    let displayName = record.name
    let nameBasis = 'source'
    let ohmVerdict = ohm === null ? 'no-coverage' : ohm.boundary ? 'checked' : 'no-majority'
    const entity = wikidataId ? entities[wikidataId] : null
    const grouping = record.name.trim().startsWith('(')
    if (entity && !grouping) {
      const lifetime = wikidataLifetime(entity)
      const middleAfterEnd = lifetime.end !== null && middle > lifetime.end
      const whollyOutside = !overlapsLifetime(lifetime, record.from, record.to)
      const other = ohm?.boundary
      const otherEntity = other?.wikidataId ? entities[other.wikidataId] : null
      const candidate = Boolean(other && other.wikidataId && other.wikidataId !== wikidataId
        && otherEntity && canNameRealm(otherEntity) && otherEntity.isPolity
        && overlapsLifetime(wikidataLifetime(otherEntity), middle, middle, 0))
      const successor = candidate && insideShare(other, record) >= SUCCESSOR_INSIDE_SHARE
      if (middleAfterEnd && successor) {
        displayName = englishName(entities, other)
        wikidataId = other.wikidataId
        nameBasis = 'openhistoricalmap'
        idBasis = 'openhistoricalmap'
        caveats.push('outside-realm-lifetime-renamed')
        if (!renamedTo.has(sourceKey(record))) renamedTo.set(sourceKey(record), new Map())
        renamedTo.get(sourceKey(record)).set(other.wikidataId, displayName)
      } else if (middleAfterEnd && candidate) {
        fragments.push({ record, other })
        if (whollyOutside) caveats.push('outside-realm-lifetime-unconfirmed')
      } else if (whollyOutside) {
        caveats.push(other && other.wikidataId === wikidataId ? 'dates-disputed-sources-differ'
          : lifetime.start !== null && record.to < lifetime.start ? 'before-realm-lifetime' : 'outside-realm-lifetime-unconfirmed')
      }
    }
    if (ohm?.boundary) {
      const agrees = (wikidataId && ohm.boundary.wikidataId === wikidataId) || ohmNameMatches(ohm.boundary, { ...record, name: displayName }, entities)
      ohmVerdict = agrees ? 'agrees' : 'differs'
    }

    results.set(record.id, {
      displayName,
      wikidataId,
      identityKey: nameBasis === 'openhistoricalmap' || !wikidataId ? `name:${normalizeRealmName(displayName)}` : `wikidata:${wikidataId}`,
      nameBasis,
      idBasis,
      ohm: ohmVerdict,
      caveats,
    })
  }
  for (const { record, other } of fragments) {
    const name = renamedTo.get(sourceKey(record))?.get(other.wikidataId)
    if (!name) continue
    const result = results.get(record.id)
    results.set(record.id, {
      ...result,
      displayName: name,
      wikidataId: other.wikidataId,
      identityKey: `name:${normalizeRealmName(name)}`,
      nameBasis: 'openhistoricalmap',
      idBasis: 'openhistoricalmap',
      ohm: 'agrees',
      caveats: [...result.caveats.filter((caveat) => caveat !== 'outside-realm-lifetime-unconfirmed'), 'outside-realm-lifetime-renamed'],
    })
  }

  // Rule 4: ruling families.
  const idByName = new Map()
  for (const record of records) {
    const result = results.get(record.id)
    if (result?.wikidataId && record.type !== 'RELATION') idByName.set(bareName(result.displayName), result.wikidataId)
  }
  for (const record of records) {
    const result = results.get(record.id)
    const entity = result?.wikidataId ? entities[result.wikidataId] : null
    if (!entity || entity.isPolity || !(entity.instanceOf ?? []).some((cls) => RULING_FAMILY_CLASSES.has(cls))) continue
    if (!FAMILY_NAME.test(record.name.trim())) continue
    const group = String(record.memberOf ?? '').replace(/^\(|\)$/g, '').trim()
    const middle = Math.round((record.from + record.to) / 2)
    const other = ohmByRecord.get(record.id)?.boundary
    const otherEntity = other?.wikidataId ? entities[other.wikidataId] : null
    // The union's name, when the family's lands are most of what the union draws in those years,
    // or the union is drawn as only itself and the family (the Kalmar Union and the House of
    // Oldenburg in 1453–58), never one of the many lands of an empire.
    const groupRecords = group ? records.filter((other) => other.name.trim() === String(record.memberOf).trim() && other.from <= record.to && other.to >= record.from) : []
    const groupArea = maxBy(groupRecords, (other) => other.areaDegrees ?? 0, 0)
    const groupMembers = new Set(records
      .filter((other) => other.memberOf && String(other.memberOf).trim() === String(record.memberOf).trim() && other.from <= record.to && other.to >= record.from)
      .map((other) => other.name.trim()))
    const unionOfFew = groupMembers.size <= UNION_MEMBERS && [...groupMembers].some((name) => bareName(name) === bareName(group))
    if (group && groupArea > 0 && ((record.areaDegrees ?? 0) >= groupArea * SAME_LANDS_SHARE || unionOfFew)) {
      const groupId = idByName.get(bareName(group)) ?? null
      results.set(record.id, { ...result, displayName: group, wikidataId: groupId, identityKey: groupId ? `wikidata:${groupId}` : `name:${normalizeRealmName(group)}`, nameBasis: 'part-of', idBasis: groupId ? 'part-of' : 'none', caveats: [...result.caveats, 'ruling-family-shown-as-its-realm'] })
    } else if (other && otherEntity && canNameRealm(otherEntity) && otherEntity.isPolity && overlapsLifetime(wikidataLifetime(otherEntity), middle, middle, 0) && insideShare(other, record) >= SAME_LANDS_SHARE && sharesLandsWithNeighbours(record, records)) {
      const name = englishName(entities, other)
      results.set(record.id, { ...result, displayName: name, wikidataId: other.wikidataId, identityKey: `name:${normalizeRealmName(name)}`, nameBasis: 'openhistoricalmap', idBasis: 'openhistoricalmap', ohm: 'agrees', caveats: [...result.caveats, 'ruling-family-shown-as-its-realm'] })
    } else {
      results.set(record.id, { ...result, caveats: [...result.caveats, 'a-ruling-family'] })
    }
  }

  // Rule 5: one identity for each unbroken run of one source realm.
  const bySource = new Map()
  for (const record of records) {
    if (record.type === 'RELATION') continue
    if (!bySource.has(sourceKey(record))) bySource.set(sourceKey(record), [])
    bySource.get(sourceKey(record)).push(record)
  }
  for (const sourceRecords of bySource.values()) {
    sourceRecords.sort((left, right) => left.from - right.from)
    const runs = []
    for (const record of sourceRecords) {
      const run = runs.at(-1)
      if (run && record.from <= run.to + RUN_GAP_YEARS) { run.records.push(record); run.to = Math.max(run.to, record.to) } else runs.push({ to: record.to, records: [record] })
    }
    for (const run of runs) {
      const kept = run.records.filter((record) => results.get(record.id).nameBasis === 'source')
      const weights = new Map()
      for (const record of kept) {
        const result = results.get(record.id)
        if (!result.wikidataId) continue
        weights.set(result.wikidataId, (weights.get(result.wikidataId) ?? 0) + (record.to - record.from + 1))
      }
      const [best] = [...weights].sort((left, right) => right[1] - left[1])
      if (!best) continue
      for (const record of kept) {
        const result = results.get(record.id)
        if (result.wikidataId === best[0] || result.idBasis === 'source-confirmed') continue
        results.set(record.id, { ...result, wikidataId: best[0], identityKey: `wikidata:${best[0]}`, idBasis: 'same-realm' })
      }
    }
  }

  // Rule 5b: duplicate military-conquest overlays (e.g. Cliopatria's "Assyrian Egypt" Q97357417
  // drawn on top of "Neo-Assyrian Empire" in 650–616 BCE) that failed to resolve to an independent
  // polity and lie >=80% inside a concurrent sovereign polity of comparable scale are demoted out
  // of active POLITY display so they never hijack the empire's label or click hit-testing.
  const polityRecords = records.filter((record) => record.type !== 'RELATION')
  for (const record of polityRecords) {
    const sourceEntity = record.wikidataId ? entities[record.wikidataId] : null
    if (!sourceEntity || sourceEntity.isPolity) continue
    if (!(sourceEntity.instanceOf ?? []).some((cls) => CONFLICT_OR_EVENT_CLASSES.has(cls))) continue
    const current = results.get(record.id)
    if (!current || current.wikidataId || !record.points?.length) continue
    const covering = polityRecords.find((other) => {
      if (other.id === record.id || other.name.trim().startsWith('(')) return false
      if (other.from > record.from || other.to < record.to) return false
      if (!other.polygons?.length || (other.areaDegrees ?? 0) < (record.areaDegrees ?? 0) * 0.5) return false
      const otherRes = results.get(other.id)
      if (!otherRes?.wikidataId) return false
      const hits = record.points.filter(([x, y]) => pointInPolygons(x, y, other.polygons)).length
      return hits / record.points.length >= 0.8
    })
    if (covering) {
      results.set(record.id, {
        ...current,
        suppressAsDuplicateOverlay: true,
        caveats: [...current.caveats, 'duplicate-conflict-overlay'],
      })
    }
  }

  // Rule 5c: umbrella-civilization transitional records (e.g. Cliopatria's "Babylonia" Q47690 in
  // 615–601 BCE right before "Neo-Babylonian Empire" Q624887 in 600–551 BCE) that lie inside an
  // adjacent period-empire's exact year-precision Wikidata lifetime and share its core territory
  // join that period-empire so the realm is not split at a rounded century boundary.
  const UMBRELLA_MIN_SPAN_YEARS = 600
  const PERIOD_MAX_SPAN_YEARS = 450
  const activePolities = polityRecords.filter((record) => !results.get(record.id)?.suppressAsDuplicateOverlay)
  for (const record of activePolities) {
    const current = results.get(record.id)
    const umbrellaEntity = current?.wikidataId ? entities[current.wikidataId] : null
    if (!umbrellaEntity || !record.points?.length || record.name.trim().startsWith('(')) continue
    const umbrellaLife = wikidataLifetime(umbrellaEntity)
    if (umbrellaLife.start === null || umbrellaLife.end === null) continue
    if (umbrellaLife.end - umbrellaLife.start < UMBRELLA_MIN_SPAN_YEARS) continue

    const adjacent = activePolities.find((other) => {
      if (other.id === record.id || !other.polygons?.length) return false
      const touches = other.from === record.to + 1 || record.from === other.to + 1
      if (!touches) return false
      const otherRes = results.get(other.id)
      if (!otherRes?.wikidataId || otherRes.wikidataId === current.wikidataId) return false
      const periodEntity = entities[otherRes.wikidataId]
      if (!periodEntity?.isPolity || !periodEntity.label) return false
      const exact = wikidataExactLifetime(periodEntity)
      if (exact.start === null || exact.end === null) return false
      if (exact.end - exact.start > PERIOD_MAX_SPAN_YEARS) return false
      // Record must fall wholly within (or within 5 years of) the period-polity's exact lifetime.
      if (record.from < exact.start - 5 || record.to > exact.end + 5) return false
      // No concurrent record of the period-polity may already exist in these years.
      const alreadyPresent = activePolities.some((third) => (
        third.id !== record.id
        && results.get(third.id)?.wikidataId === otherRes.wikidataId
        && third.from <= record.to
        && third.to >= record.from
      ))
      if (alreadyPresent) return false
      const hits = record.points.filter(([x, y]) => pointInPolygons(x, y, other.polygons)).length
      return hits / record.points.length >= 0.7
    })

    if (adjacent) {
      const adjRes = results.get(adjacent.id)
      const periodEntity = entities[adjRes.wikidataId]
      const nextName = adjRes.displayName || periodEntity.label
      results.set(record.id, {
        ...current,
        displayName: nextName,
        wikidataId: adjRes.wikidataId,
        identityKey: `wikidata:${adjRes.wikidataId}`,
        nameBasis: 'period-continuity',
        idBasis: 'period-continuity',
        caveats: [...current.caveats, 'umbrella-assigned-to-period-polity'],
      })
    }
  }

  return results
}

const ROUNDED_SNAPSHOT_MIN_SHIFT = 15
const ROUNDED_SNAPSHOT_MAX_CAP = 55

function maxShiftForRecord(record) {
  const span = Math.max(1, record.to - record.from + 1)
  return Math.min(ROUNDED_SNAPSHOT_MAX_CAP, Math.max(ROUNDED_SNAPSHOT_MIN_SHIFT, Math.floor(span * 0.55)))
}

function isRoundedCliopatriaBoundary(record, edge) {
  if ((record.to - record.from) < 4) return false
  const srcStart = Number.isSafeInteger(record.sourceFrom) ? record.sourceFrom : (record.from <= 0 ? record.from - 1 : record.from)
  const srcEnd = Number.isSafeInteger(record.sourceTo) ? record.sourceTo : (record.to <= 0 ? record.to - 1 : record.to)
  if (edge === 'start') {
    return srcStart === 0 || srcStart === 1 || (Math.abs(srcStart) >= 10 && Math.abs(srcStart) % 5 === 0)
  }
  const nextTick = srcEnd + 1
  return nextTick === 0 || nextTick === 1 || (Math.abs(nextTick) >= 10 && Math.abs(nextTick) % 5 === 0)
}

function geometriesOverlapCore(a, b) {
  if (a.points?.length && b.polygons?.length) {
    const hits = a.points.filter(([x, y]) => pointInPolygons(x, y, b.polygons)).length
    if (hits / a.points.length >= 0.5) return true
  }
  if (b.points?.length && a.polygons?.length) {
    const hits = b.points.filter(([x, y]) => pointInPolygons(x, y, a.polygons)).length
    if (hits / b.points.length >= 0.5) return true
  }
  return false
}

/**
 * Aligns rounded multi-year Cliopatria snapshot boundaries (e.g. 900 BCE instead of 911 BCE for
 * Neo-Assyrian Empire; 615 BCE..531 BCE instead of 626 BCE..539 BCE for Neo-Babylonian Empire) to
 * exact year-precision Wikidata inception/dissolution dates when within +/-15 years, adjusting
 * direct spatial predecessor/successor edges so transitions have zero unintended gaps or self-overlaps.
 * Raw `source_from_year` and `source_to_year` stay untouched in SQLite for full provenance.
 */
export function alignRoundedSnapshotYears({ records, results, entities }) {
  const adjustments = new Map()
  const active = records.filter((record) => record.type !== 'RELATION' && !results.get(record.id)?.suppressAsDuplicateOverlay)
  const curFrom = (record) => adjustments.get(record.id)?.from ?? record.from
  const curTo = (record) => adjustments.get(record.id)?.to ?? record.to
  const setSpan = (record, nextFrom, nextTo) => {
    if (nextFrom > nextTo) return false
    adjustments.set(record.id, { from: nextFrom, to: nextTo })
    return true
  }

  // Group records into contiguous runs by reconciled Wikidata polity id.
  const byQid = new Map()
  for (const record of active) {
    const qid = results.get(record.id)?.wikidataId
    if (!qid || record.name.trim().startsWith('(')) continue
    if (!byQid.has(qid)) byQid.set(qid, [])
    byQid.get(qid).push(record)
  }

  for (const [qid, qidRecords] of byQid.entries()) {
    const entity = entities[qid]
    if (!entity?.isPolity) continue
    const exact = wikidataExactLifetime(entity)
    if (exact.start === null && exact.end === null) continue

    qidRecords.sort((a, b) => a.from - b.from || a.to - b.to)
    // Skip fragmented multi-era polities with multiple disjoint runs >30y apart unless only one run overlaps exact lifetime.
    const runs = []
    for (const record of qidRecords) {
      const last = runs.at(-1)
      if (last && record.from <= last.maxTo + RUN_GAP_YEARS) {
        last.records.push(record)
        last.maxTo = Math.max(last.maxTo, record.to)
      } else {
        runs.push({ minFrom: record.from, maxTo: record.to, records: [record] })
      }
    }
    const matchingRuns = runs.filter((run) => {
      const tol = Math.max( maxShiftForRecord(run.records[0]), maxShiftForRecord(run.records.at(-1)) )
      return (exact.start === null || run.maxTo >= exact.start - tol)
        && (exact.end === null || run.minFrom <= exact.end + tol)
    })
    if (matchingRuns.length !== 1) continue
    const run = matchingRuns[0]
    const first = run.records[0]
    const last = run.records.at(-1)

    // 1. Align rounded opening snapshot edge to exact inception (e.g. 2300 BCE -> 2334 BCE Akkad, 900 BCE -> 911 BCE Neo-Assyria, 615 BCE -> 626 BCE Neo-Babylon).
    if (exact.start !== null && isRoundedCliopatriaBoundary(first, 'start')) {
      const oldFrom = curFrom(first)
      const maxStartShift = maxShiftForRecord(first)
      if (exact.start !== oldFrom && Math.abs(exact.start - oldFrom) <= maxStartShift && exact.start <= curTo(first) - 1) {
        let targetStart = exact.start
        if (targetStart < oldFrom) {
          // Extending earlier: trim any predecessor whose run ended right at `oldFrom - 1` on the same core lands,
          // but never truncate a predecessor earlier than its own attested year-precision dissolution date!
          const predecessors = active.filter((other) => (
            other.id !== first.id
            && results.get(other.id)?.wikidataId !== qid
            && curTo(other) === oldFrom - 1
            && curFrom(other) <= targetStart - 2
            && geometriesOverlapCore(first, other)
          ))
          for (const pred of predecessors) {
            const predQid = results.get(pred.id)?.wikidataId
            const predExact = predQid && entities[predQid] ? wikidataExactLifetime(entities[predQid]) : null
            if (predExact?.end !== null && predExact?.end !== undefined && predExact.end >= targetStart && predExact.end < oldFrom) {
              targetStart = Math.max(targetStart, predExact.end + 1)
            }
          }
          if (targetStart < oldFrom) {
            for (const pred of predecessors) {
              const predQid = results.get(pred.id)?.wikidataId
              const predContinues = predQid && active.some((later) => (
                later.id !== pred.id
                && results.get(later.id)?.wikidataId === predQid
                && curFrom(later) >= oldFrom
                && (later.areaDegrees ?? 0) > (first.areaDegrees ?? 0) * 2
              ))
              if (!predContinues && curFrom(pred) <= targetStart - 1) {
                setSpan(pred, curFrom(pred), targetStart - 1)
              }
            }
          }
        }
        if (targetStart !== oldFrom && targetStart <= curTo(first) - 1) {
          setSpan(first, targetStart, curTo(first))
        }
      }
    }

    // 2. Align rounded closing snapshot edge to exact dissolution (e.g. 531 BCE -> 539 BCE, 601 BCE -> 609 BCE).
    if (exact.end !== null && isRoundedCliopatriaBoundary(last, 'end')) {
      const oldTo = curTo(last)
      const maxEndShift = maxShiftForRecord(last)
      if (exact.end !== oldTo && Math.abs(exact.end - oldTo) <= maxEndShift && curFrom(last) <= exact.end) {
        let targetEnd = exact.end
        if (targetEnd > oldTo) {
          // Extending later: never push an overlapping spatial successor past its own attested year-precision inception.
          const successors = active.filter((other) => (
            other.id !== last.id
            && results.get(other.id)?.wikidataId !== qid
            && curFrom(other) === oldTo + 1
            && geometriesOverlapCore(last, other)
          ))
          for (const succ of successors) {
            const succQid = results.get(succ.id)?.wikidataId
            const succExact = succQid && entities[succQid] ? wikidataExactLifetime(entities[succQid]) : null
            if (succExact?.start !== null && succExact?.start !== undefined && succExact.start <= targetEnd && succExact.start > oldTo) {
              targetEnd = Math.min(targetEnd, succExact.start - 1)
            }
          }
        }
        if (targetEnd < oldTo) {
          // Ending earlier than Cliopatria's rounded tick: pull forward any successor starting at `oldTo + 1`
          // that swallowed these lands, and trim any pre-conquest snapshot of that same successor ending at `oldTo`.
          const successors = active.filter((other) => (
            other.id !== last.id
            && results.get(other.id)?.wikidataId !== qid
            && curFrom(other) === oldTo + 1
            && geometriesOverlapCore(last, other)
          ))
          for (const succ of successors) {
            const succQid = results.get(succ.id)?.wikidataId
            const preSnapshots = succQid
              ? active.filter((pre) => pre.id !== succ.id && results.get(pre.id)?.wikidataId === succQid && curTo(pre) === oldTo)
              : []
            if (preSnapshots.every((pre) => curFrom(pre) <= targetEnd)) {
              for (const pre of preSnapshots) setSpan(pre, curFrom(pre), targetEnd)
              setSpan(succ, targetEnd + 1, curTo(succ))
            }
          }
        }
        if (targetEnd !== oldTo && curFrom(last) <= targetEnd) {
          setSpan(last, curFrom(last), targetEnd)
        }
      }
    }
  }

  return adjustments
}

function pointInRing(x, y, ring) {
  let inside = false
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [xi, yi] = ring[index]
    const [xj, yj] = ring[previous]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

// Whether a record draws the same lands as the record of the same source realm just before or
// just after it. One that does not (the source's Qajar record of 1895–97 reaches into the East
// Indies) is a drawing error, and is not renamed from what lies under its stray parts.
function sharesLandsWithNeighbours(record, records) {
  const sameRealm = records.filter((other) => other.id !== record.id && other.name === record.name && other.wikidataId === record.wikidataId && other.polygons?.length)
  const before = sameRealm.filter((other) => other.to < record.from).sort((left, right) => right.to - left.to)[0]
  const after = sameRealm.filter((other) => other.from > record.to).sort((left, right) => left.from - right.from)[0]
  const neighbours = [before, after].filter((other) => other && (other.to < record.from ? record.from - other.to : other.from - record.to) <= RUN_GAP_YEARS)
  if (neighbours.length === 0 || !record.points?.length) return true
  return neighbours.some((other) => record.points.filter(([x, y]) => pointInPolygons(x, y, other.polygons)).length >= record.points.length * SAME_LANDS_SHARE)
}

export function pointInPolygons(x, y, polygons) {
  return polygons.some((polygon) => pointInRing(x, y, polygon[0]) && !polygon.slice(1).some((hole) => pointInRing(x, y, hole)))
}

function ringArea(ring) {
  let sum = 0
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    sum += (ring[previous][0] - ring[index][0]) * (ring[previous][1] + ring[index][1])
  }
  return Math.abs(sum / 2)
}

// Up to `count` points inside a realm's borders, shared over its three largest parts (an outlying
// island never stands for the whole realm): a grid over each part's extent, keeping the points
// that fall inside it.
export function samplePointsInside(geometry, count = 5) {
  const polygons = geometry?.type === 'MultiPolygon' ? geometry.coordinates : geometry?.type === 'Polygon' ? [geometry.coordinates] : []
  const parts = polygons.filter((polygon) => polygon?.[0]?.length >= 4).sort((left, right) => ringArea(right[0]) - ringArea(left[0])).slice(0, 3)
  const points = []
  for (const [partIndex, polygon] of parts.entries()) {
    const share = Math.ceil((count - points.length) / (parts.length - partIndex))
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const [x, y] of polygon[0]) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y) }
    const inside = []
    for (let row = 1; row <= 6; row += 1) {
      for (let column = 1; column <= 6; column += 1) {
        const x = minX + ((maxX - minX) * column) / 7
        const y = minY + ((maxY - minY) * row) / 7
        if (pointInPolygons(x, y, [polygon])) inside.push([x, y])
      }
    }
    const step = Math.max(1, Math.floor(inside.length / share))
    let taken = 0
    for (let index = 0; index < inside.length && taken < share && points.length < count; index += step) { points.push(inside[index]); taken += 1 }
  }
  return points
}
