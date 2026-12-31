// Answers lineage questions from the installed Earth pack, custom-world `minnex.study-lineage/1`
// packs (`local-packs/<packId>/lineage.json[.gz]` or installed catalog packs declaring `worldId`),
// and a book's own relationship graph for the people a book names.

import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'

import { EARTH_WORLD_CALENDAR } from '../atlas/world/world-calendar.mjs'
import { isInstalledWorldPackState } from '../surfaces/worlds-catalog.mjs'
import { getWorkCorpusEntry, listCorpusEntries } from '../corpus/corpus-registry.mjs'
import { legacyQidOf, normalizeCanonicalEntityId, worldIdOfEntityId } from '../corpus/entity-ids.mjs'
import { notablePerson } from '../corpus/notable-people.mjs'
import { bookTreePeople, bookTreeRelatives, bookTreeStart } from './lineage-book-tree.mjs'
import { lineageEdgesFromGraph } from './lineage-edges.mjs'
import {
  LINEAGE_ASSET_ID,
  LINEAGE_RESOURCE_ID,
  STUDY_LINEAGE_FORMAT,
  findNearestMappedRuler,
  findOffices,
  findPeople,
  houseMembers,
  houseSummary,
  lineagePerson,
  normalizeStudyLineagePack,
  officeFamily,
  officeHolders,
  officePlaceBounds,
  officeSkeleton,
  officeSuccession,
  personFamily,
  personRealmQuery,
  personRealms,
  polityFamilyCore,
  realmOffices,
  reignContext,
  rulersAt,
  studyLineagePackProblems,
  treePeople,
  treeRelatives,
  treeStart,
} from './lineage-pack.mjs'
import { QID_RE, bookFamilies, bookFamily, bookPeopleOfItem, bookPerson, indexBookPeople } from './lineage-people.mjs'

const WORLD_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/u
const MAX_LINEAGE_BYTES = 20 * 1024 * 1024
const MAX_WORLD_JSON_BYTES = 2 * 1024 * 1024
const STUDY_WORLD_FORMAT = 'minnex.study-world/1'

function resolveWorldOption(options) {
  const raw = typeof options === 'string' ? options : options?.worldId
  if (!raw || typeof raw !== 'string') return 'earth'
  const trimmed = raw.trim()
  return WORLD_ID_RE.test(trimmed) ? trimmed : 'earth'
}

function isGzipBuffer(buffer) {
  return buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b
}

function parseMaybeGzipJson(bytes) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  const text = isGzipBuffer(buffer) ? gunzipSync(buffer).toString('utf8') : buffer.toString('utf8')
  return JSON.parse(text)
}

async function readSafeFileUnder(rootReal, filePath, maxBytes) {
  const fileStat = await lstat(filePath).catch(() => null)
  if (!fileStat || !fileStat.isFile() || fileStat.isSymbolicLink() || fileStat.size > maxBytes) {
    return null
  }
  const resolved = await realpath(filePath).catch(() => null)
  if (!resolved || !resolved.startsWith(`${rootReal}${sep}`)) return null
  return { path: resolved, mtimeMs: fileStat.mtimeMs, size: fileStat.size }
}

// Derives a person's siblings in the pack from explicit sibling edges and shared parents' children,
// preserving chronological birth order and excluding the person themself.
function packSiblings(pack, personId, parentIds = []) {
  const queryIds = [personId, ...parentIds].filter((id) => Object.hasOwn(pack.people ?? {}, id))
  if (queryIds.length === 0) return []
  const records = new Map(treePeople(pack, queryIds).map((record) => [record.id, record]))
  const seen = new Set([personId])
  const siblingIds = []
  const addId = (id) => {
    if (!id || seen.has(id) || !Object.hasOwn(pack.people, id)) return
    seen.add(id)
    siblingIds.push(id)
  }
  for (const id of records.get(personId)?.siblings ?? []) addId(id)
  for (const parentId of parentIds) {
    for (const childId of records.get(parentId)?.children ?? []) addId(childId)
  }
  const bornOf = (id) => pack.people[id]?.born?.year ?? pack.people[id]?.died?.year ?? Number.MAX_SAFE_INTEGER
  siblingIds.sort((left, right) => bornOf(left) - bornOf(right) || left.localeCompare(right))
  return siblingIds.map((id) => ({ id, label: pack.people[id].label }))
}

// Picks the best installed book entity for a canonical relative, preferring the current book first
// and otherwise the book with the most passages naming them.
function resolveBookMatch(index, itemId, preferredWorkId) {
  const hits = bookPeopleOfItem(index, itemId)
  if (hits.length === 0) return null
  if (preferredWorkId) {
    const sameWork = hits.filter((hit) => hit.workId === preferredWorkId)
    if (sameWork.length > 0) {
      return [...sameWork].sort((left, right) => (right.passages ?? 0) - (left.passages ?? 0) || left.id.localeCompare(right.id))[0]
    }
  }
  return [...hits].sort((left, right) => (right.passages ?? 0) - (left.passages ?? 0) || left.workId.localeCompare(right.workId) || left.id.localeCompare(right.id))[0]
}

function normalizeEarthPersonId(personId) {
  return legacyQidOf(personId) ?? personId
}

function findCatalogLineageAsset(resource) {
  if (!Array.isArray(resource?.assets)) return null
  return resource.assets.find((asset) => (
    asset?.id === 'lineage'
    || asset?.role === 'lineage'
    || (typeof asset?.name === 'string' && /^lineage\.json(?:\.gz)?$/u.test(asset.name))
  )) ?? null
}

export class LineageService {
  constructor(resourceStore, graphService, { worldAtlasService = null, localPacksDir = null, catalogRegistry = null } = {}) {
    this.resourceStore = resourceStore
    this.graphService = graphService
    this.worldAtlasService = worldAtlasService
    this.catalogRegistry = catalogRegistry ?? resourceStore?.catalogRegistry ?? null
    this.localPacksDir = localPacksDir ?? this.catalogRegistry?.localPacksDir ?? null
    this.loaded = null
    this.booksByWorld = new Map()
    this.customFileCache = new Map()
    this.customCatalogCache = new Map()
  }

  setWorldAtlasService(worldAtlasService) {
    this.worldAtlasService = worldAtlasService
  }

  async #earthPack() {
    if (!this.resourceStore || typeof this.resourceStore.readActiveManifest !== 'function') return null
    const manifest = await this.resourceStore.readActiveManifest(LINEAGE_RESOURCE_ID)
    if (!manifest) return null
    if (this.loaded?.version !== manifest.sourceVersion) {
      const pack = this.resourceStore.readInstalledAsset(LINEAGE_RESOURCE_ID, LINEAGE_ASSET_ID)
        .then(({ bytes }) => JSON.parse(gunzipSync(bytes).toString('utf8')))
      this.loaded = { version: manifest.sourceVersion, pack }
      pack.catch(() => { if (this.loaded?.pack === pack) this.loaded = null })
    }
    return this.loaded.pack
  }

  async #readLocalWorldMeta(dirReal) {
    const worldInfo = await readSafeFileUnder(dirReal, join(dirReal, 'world.json'), MAX_WORLD_JSON_BYTES)
    if (!worldInfo) return null
    try {
      const parsed = JSON.parse(await readFile(worldInfo.path, 'utf8'))
      if (parsed?.format !== STUDY_WORLD_FORMAT) return null
      return {
        worldId: parsed.worldId,
        title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : null,
        calendar: parsed.calendar && typeof parsed.calendar === 'object' ? parsed.calendar : null,
        mtimeMs: worldInfo.mtimeMs,
        size: worldInfo.size,
      }
    } catch {
      return null
    }
  }

  async #discoverCustomWorlds() {
    // 0.9.0 public release is strictly Earth-only; ignore any legacy showcase or custom-world
    // lineage packs present on disk or in catalog registries.
    return new Map()
  }

  async #pack(worldId = 'earth') {
    const resolved = resolveWorldOption(worldId)
    if (resolved === 'earth') return this.#earthPack()
    const custom = await this.#discoverCustomWorlds()
    return custom.get(resolved)?.pack ?? null
  }

  /**
   * Lists worlds available in Lineage: Earth (always first) plus every installed custom world
   * carrying a valid `minnex.study-lineage/1` pack, with calendar & counts for UI switching.
   */
  async listWorlds() {
    const [earthPack, earthBooksIndex, customWorlds] = await Promise.all([
      this.#earthPack(),
      this.#bookIndex('earth'),
      this.#discoverCustomWorlds(),
    ])
    const earthBookList = bookFamilies(earthBooksIndex)
    const earthOffices = earthPack ? findOffices(earthPack, '', 5000).length : 0
    const earthPeople = earthPack ? Object.keys(earthPack.people ?? {}).length : 0

    const worlds = [{
      worldId: 'earth',
      title: 'Earth',
      source: 'Wikidata',
      installed: earthPack !== null,
      hasLineageData: earthPack !== null || earthBookList.length > 0,
      officeCount: earthOffices,
      peopleCount: earthPeople,
      calendar: EARTH_WORLD_CALENDAR,
    }]

    for (const entry of [...customWorlds.values()].sort((left, right) => left.title.localeCompare(right.title, 'en-US'))) {
      const officeCount = Object.keys(entry.pack.offices ?? {}).length
      const peopleCount = Object.keys(entry.pack.people ?? {}).length
      if (officeCount === 0 && peopleCount === 0) continue
      worlds.push({
        worldId: entry.worldId,
        title: entry.title,
        source: entry.source,
        installed: true,
        hasLineageData: true,
        officeCount,
        peopleCount,
        ...(entry.calendar ? { calendar: entry.calendar } : {}),
      })
    }

    return worlds
  }

  async realm(realmId, options = {}) {
    const worldId = resolveWorldOption(options)
    const pack = await this.#pack(worldId)
    return { realmId, installed: pack !== null, offices: pack ? realmOffices(pack, realmId) : [] }
  }

  async offices(query, options = {}) {
    const worldId = resolveWorldOption(options)
    const pack = await this.#pack(worldId)
    return { installed: pack !== null, offices: pack ? findOffices(pack, query) : [] }
  }

  /** The people and offices whose names match what was typed, for the main search. */
  async find(query, options = {}) {
    const worldId = resolveWorldOption(options)
    const pack = await this.#pack(worldId)
    return { installed: pack !== null, people: pack ? findPeople(pack, query) : [], offices: pack ? findOffices(pack, query, 6) : [] }
  }

  async rulers(realm, year, options = {}) {
    const worldId = resolveWorldOption(options)
    const pack = await this.#pack(worldId)
    if (!pack) return { installed: false, office: null, rulers: [], before: null, after: null }
    const result = rulersAt(pack, realm, year)
    if (result.rulers.length === 0) return { installed: true, ...result }
    const index = await this.#bookIndex(worldId)
    return {
      installed: true,
      ...result,
      rulers: result.rulers.map((ruler) => {
        const books = bookPeopleOfItem(index, ruler.id)
        return books.length > 0 ? { ...ruler, books } : ruler
      }),
    }
  }

  // The people the installed books of `worldId` name, read again only when a book's graph is rebuilt.
  async #bookIndex(worldId = 'earth') {
    const resolved = resolveWorldOption(worldId)
    const graphs = (await Promise.all(
      listCorpusEntries()
        .filter((entry) => entry.graph && (entry.worldId ?? 'earth') === resolved)
        .map(async (entry) => {
          try {
            return { corpusId: entry.id, graph: await this.graphService.corpusGraph(entry.id) }
          } catch {
            // A book whose graph cannot be read adds no family, and leaves the others as they are.
            return null
          }
        }),
    )).filter((found) => found && found.graph.nodes?.length > 0)
    const cached = this.booksByWorld.get(resolved)
    const same = cached && cached.graphs.length === graphs.length && cached.graphs.every((known, index) => known.graph === graphs[index].graph)
    if (!same) this.booksByWorld.set(resolved, { graphs, index: indexBookPeople(graphs) })
    return this.booksByWorld.get(resolved).index
  }

  async family(selection) {
    const worldId = resolveWorldOption(selection?.worldId)
    if (selection.person) {
      if (worldId === 'earth') {
        const personId = normalizeEarthPersonId(selection.person)
        if (!QID_RE.test(personId)) return bookFamily(await this.#bookIndex('earth'), selection.person, selection.generations)
        const pack = await this.#pack('earth')
        return pack ? personFamily(pack, personId, selection.generations) : null
      }
      const pack = await this.#pack(worldId)
      if (pack && Object.hasOwn(pack.people ?? {}, selection.person)) {
        return personFamily(pack, selection.person, selection.generations)
      }
      return bookFamily(await this.#bookIndex(worldId), selection.person, selection.generations)
    }
    const pack = await this.#pack(worldId)
    if (!pack) return null
    return officeFamily(pack, selection.office, selection.range)
  }

  /** The first view of a person's family, as records the graph can grow from. */
  async treeStart(person, options = {}) {
    const worldId = resolveWorldOption(options)
    if (worldId === 'earth') {
      const personId = normalizeEarthPersonId(person)
      if (!QID_RE.test(personId)) return bookTreeStart(await this.#bookIndex('earth'), person)
      const pack = await this.#pack('earth')
      return pack ? treeStart(pack, personId) : null
    }
    const pack = await this.#pack(worldId)
    if (pack && Object.hasOwn(pack.people ?? {}, person)) return treeStart(pack, person)
    return bookTreeStart(await this.#bookIndex(worldId), person)
  }

  /** Records for these people, pack records and book people alike. */
  async treePeople(ids, options = {}) {
    const worldId = resolveWorldOption(options)
    if (worldId === 'earth') {
      const normalized = ids.map((id) => ({ raw: id, earth: normalizeEarthPersonId(id) }))
      const wikidata = normalized.filter((item) => QID_RE.test(item.earth)).map((item) => item.earth)
      const books = normalized.filter((item) => !QID_RE.test(item.earth)).map((item) => item.raw)
      const pack = wikidata.length > 0 ? await this.#pack('earth') : null
      return [...(pack ? treePeople(pack, wikidata) : []), ...(books.length > 0 ? bookTreePeople(await this.#bookIndex('earth'), books) : [])]
    }
    const pack = await this.#pack(worldId)
    const inPack = pack ? ids.filter((id) => Object.hasOwn(pack.people ?? {}, id)) : []
    const remaining = pack ? ids.filter((id) => !Object.hasOwn(pack.people ?? {}, id)) : ids
    return [
      ...(pack && inPack.length > 0 ? treePeople(pack, inPack) : []),
      ...(remaining.length > 0 ? bookTreePeople(await this.#bookIndex(worldId), remaining) : []),
    ]
  }

  /** One page of a person's parents, children, partners or siblings. */
  async treeRelatives(person, relation, offset, limit, options = {}) {
    const worldId = resolveWorldOption(options)
    if (worldId === 'earth') {
      const personId = normalizeEarthPersonId(person)
      if (!QID_RE.test(personId)) return bookTreeRelatives(await this.#bookIndex('earth'), person, relation, offset, limit)
      const pack = await this.#pack('earth')
      return pack ? treeRelatives(pack, personId, relation, offset, limit) : null
    }
    const pack = await this.#pack(worldId)
    if (pack && Object.hasOwn(pack.people ?? {}, person)) {
      return treeRelatives(pack, person, relation, offset, limit)
    }
    return bookTreeRelatives(await this.#bookIndex(worldId), person, relation, offset, limit)
  }

  async house(houseId, options = {}) {
    const worldId = resolveWorldOption(options)
    const pack = await this.#pack(worldId)
    return pack ? houseSummary(pack, houseId) : null
  }

  async houseMembers(houseId, offset, limit, options = {}) {
    const worldId = resolveWorldOption(options)
    const pack = await this.#pack(worldId)
    return pack ? houseMembers(pack, houseId, offset, limit) : null
  }

  async officeHolders(officeId, range, offset, limit, options = {}) {
    const worldId = resolveWorldOption(options)
    const pack = await this.#pack(worldId)
    return pack ? officeHolders(pack, officeId, range, offset, limit, options) : null
  }

  async officeSkeleton(officeId, range = {}, options = {}) {
    const worldId = resolveWorldOption(options)
    const pack = await this.#pack(worldId)
    return pack ? officeSkeleton(pack, officeId, range) : null
  }

  async #resolveRealmQuery(pack, resolvedPersonId, query, worldAtlasService, { signal, includeNearest = false, deathYear = null } = {}) {
    const fold = (value) => String(value ?? '')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/['’]/gu, '')
      .toLocaleLowerCase('en-US')
      .replace(/[^\p{L}\p{N} ]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
    const compassOf = (value) => {
      const match = fold(value).match(/\b(north|south|east|west|northern|southern|eastern|western)\b/u)
      if (!match) return null
      if (match[1].startsWith('north')) return 'north'
      if (match[1].startsWith('south')) return 'south'
      if (match[1].startsWith('east')) return 'east'
      return 'west'
    }
    const queryCompass = compassOf(query.realm)
    const allowedCores = new Set((query.familyCores ?? []).map((core) => fold(core)).filter((core) => core.length >= 4))
    const exactAllowed = new Set(
      [
        query.realm,
        ...(query.wikidataIds ?? []).map((id) => pack.realms?.[id]?.label),
        ...(query.wikidataIds ?? []).flatMap((id) => pack.realms?.[id]?.names ?? []),
      ]
        .map(fold)
        .filter((value) => value.length >= 4),
    )

    const matchesPolityFamily = (candidateName) => {
      const clean = String(candidateName ?? '').replace(/^\s*\(\s*|\s*\)\s*$/gu, '').trim()
      const folded = fold(clean)
      if (folded.length < 4) return false
      const candCompass = compassOf(clean)
      if (queryCompass && candCompass && queryCompass !== candCompass) return false
      if (exactAllowed.has(folded)) return true
      const candCore = polityFamilyCore(clean)
      if (candCore && allowedCores.has(candCore)) return true
      for (const core of allowedCores) {
        if (!core.includes(' ') && folded.endsWith(` ${core}`)) return true
      }
      return false
    }

    let {
      snapshots = [],
      initialTarget = null,
      capitals = [],
      nearestSnapshot = null,
    } = await worldAtlasService.realmSnapshotsIn(
      {
        wikidataIds: query.wikidataIds,
        ...(includeNearest && Array.isArray(query.trackWikidataIds) && query.trackWikidataIds.length > 0
          ? { nearestWikidataIds: query.trackWikidataIds }
          : {}),
        from: query.from,
        to: query.to,
        year: query.year,
        ...(Number.isSafeInteger(deathYear) ? { deathYear } : {}),
      },
      { signal },
    )

    // Name fallback when Cliopatria does not carry the Wikidata item directly (or carries a
    // historical-period / ethnic / order QID absent from pack.realms, e.g. Asuka/Nara/Heian
    // Japan, Teutonic Order, Lombards, Bavarians, Carolingian Empire): keep polygons whose own
    // realm card lists this ruler OR whose polity name/family core unambiguously matches.
    if (snapshots.length === 0 && typeof worldAtlasService.realmsNamed === 'function') {
      const namesToTry = [...new Set([query.realm, ...(query.fallbackNames ?? [])].filter((value) => typeof value === 'string' && value.trim().length >= 3))].slice(0, 5)
      const confirmed = []
      const seenCandidateIds = new Set()
      for (const candidateName of namesToTry) {
        const candidates = await worldAtlasService.realmsNamed(
          { name: candidateName, from: query.from, to: query.to },
          { signal },
        )
        for (const candidate of candidates) {
          if (seenCandidateIds.has(candidate.id)) continue
          const checkYear = Math.min(Math.max(query.from, candidate.validFrom), candidate.validTo)
          const byName = rulersAt(pack, { id: null, names: [candidate.name] }, checkYear)
          const listedOnCard = byName.rulers.some((ruler) => ruler.id === resolvedPersonId)
            || (candidate.wikidataId
              ? rulersAt(pack, { id: candidate.wikidataId, names: [candidate.name] }, checkYear).rulers.some((ruler) => ruler.id === resolvedPersonId)
              : false)
          if (listedOnCard || matchesPolityFamily(candidate.name)) {
            seenCandidateIds.add(candidate.id)
            confirmed.push({
              id: candidate.id,
              name: candidate.name,
              rawName: candidate.rawName ?? candidate.name,
              wikidataId: candidate.wikidataId ?? null,
              startYear: candidate.validFrom,
              endYear: candidate.validTo,
              areaSqKm: null,
              ...(candidate.bbox ? { bbox: candidate.bbox } : {}),
              listedOnCard,
            })
          }
        }
        if (confirmed.length > 0) break
      }
      if (confirmed.length > 0) {
        const nonParen = confirmed.filter((item) => !/^\s*\(.*\)\s*$/u.test(item.rawName))
        const preferred = nonParen.length > 0 ? nonParen : confirmed
        // Upgrade confirmed fallback Wikidata IDs through realmSnapshotsIn when possible so
        // snapshots carry full geometry bboxes, areaSqKm, and capitals cleanly.
        const confirmedQids = [...new Set(preferred.map((item) => item.wikidataId).filter(Boolean))]
        if (confirmedQids.length > 0) {
          const upgraded = await worldAtlasService.realmSnapshotsIn(
            {
              wikidataIds: confirmedQids,
              from: query.from,
              to: query.to,
              year: query.year,
              ...(Number.isSafeInteger(deathYear) ? { deathYear } : {}),
            },
            { signal },
          )
          if ((upgraded.snapshots ?? []).length > 0) {
            snapshots = upgraded.snapshots
            initialTarget = upgraded.initialTarget ?? null
            capitals = upgraded.capitals ?? []
            nearestSnapshot = null
          }
        }
        if (snapshots.length === 0) {
          preferred.sort((left, right) => (
            Number(right.listedOnCard) - Number(left.listedOnCard)
            || left.startYear - right.startYear
            || left.endYear - right.endYear
          ))
          const chosen = preferred.find((item) => item.startYear <= query.year && query.year <= item.endYear) ?? preferred[0]
          snapshots = preferred.map(({ rawName: _raw, listedOnCard: _listed, ...snap }) => snap)
          initialTarget = {
            id: chosen.id,
            name: chosen.name,
            year: Math.min(Math.max(query.year, chosen.startYear), chosen.endYear),
          }
          nearestSnapshot = null
        }
      }
    }

    // All-time name fallback for nearestSnapshot when the polity's mapped polygons live under
    // period/order/ethnic QIDs outside pack.realms (e.g. Emperor Jimmu -> Asuka Japan 540 CE,
    // early Grand Master of the Teutonic Knights -> Teutonic Order 1236 CE).
    if (snapshots.length === 0 && !nearestSnapshot && includeNearest && typeof worldAtlasService.realmsNamed === 'function') {
      const namesToTry = [...new Set([query.realm, ...(query.fallbackNames ?? [])].filter((value) => typeof value === 'string' && value.trim().length >= 3))].slice(0, 4)
      const matched = []
      const seen = new Set()
      for (const candidateName of namesToTry) {
        const candidates = await worldAtlasService.realmsNamed(
          { name: candidateName, from: -10000, to: 2100 },
          { signal },
        )
        for (const candidate of candidates) {
          if (seen.has(candidate.id)) continue
          if (!matchesPolityFamily(candidate.name)) continue
          seen.add(candidate.id)
          matched.push(candidate)
        }
        if (matched.length > 0) break
      }
      if (matched.length > 0) {
        const nonParen = matched.filter((item) => !/^\s*\(.*\)\s*$/u.test(item.rawName ?? item.name))
        const pool = nonParen.length > 0 ? nonParen : matched
        const distanceOf = (item) => (
          item.validFrom > query.to
            ? item.validFrom - query.to
            : item.validTo < query.from
              ? query.from - item.validTo
              : 0
        )
        pool.sort((left, right) => distanceOf(left) - distanceOf(right) || left.validFrom - right.validFrom)
        const best = pool[0]
        if (best.wikidataId) {
          const upgraded = await worldAtlasService.realmSnapshotsIn(
            { wikidataIds: [best.wikidataId], from: query.from, to: query.to, year: query.year },
            { signal },
          )
          if (upgraded.nearestSnapshot) nearestSnapshot = upgraded.nearestSnapshot
        }
        if (!nearestSnapshot) {
          const direction = best.validFrom > query.to ? 'after' : 'before'
          nearestSnapshot = {
            id: best.id,
            name: best.name,
            wikidataId: best.wikidataId ?? null,
            startYear: best.validFrom,
            endYear: best.validTo,
            year: direction === 'after' ? best.validFrom : best.validTo,
            direction,
            ...(best.bbox ? { bbox: best.bbox } : {}),
          }
        }
      }
    }

    return { snapshots, initialTarget, capitals, nearestSnapshot }
  }

  /**
   * Shared map-availability lookup for Lineage right pane (`GET /api/lineage/on-map`), using the
   * exact same umbrella/polity-family resolution pipeline as `reign()` so Lineage and Reign Mode
   * never disagree.
   */
  async personOnMap({ personId, officeId = '', worldId: rawWorldId = 'earth', worldAtlasService = this.worldAtlasService, signal } = {}) {
    const worldId = resolveWorldOption(rawWorldId)
    const pack = await this.#pack(worldId)
    if (!pack) return { realm: null, target: null, mapReady: true }
    const resolvedPersonId = worldId === 'earth' ? normalizeEarthPersonId(personId) : personId
    const realms = personRealmQuery(pack, resolvedPersonId, officeId)
    if (!realms) return { realm: null, target: null, mapReady: true }
    if (worldId !== 'earth') {
      return { realm: realms.realm ?? null, target: null, mapReady: true }
    }
    if (!worldAtlasService) {
      return { realm: realms.realm ?? null, target: null, mapReady: false }
    }
    try {
      const resolved = await this.#resolveRealmQuery(pack, resolvedPersonId, realms, worldAtlasService, {
        signal,
        includeNearest: true,
      })
      const target = resolved.initialTarget
        ?? (resolved.snapshots[0]
          ? {
              id: resolved.snapshots[0].id,
              name: resolved.snapshots[0].name,
              year: Math.min(Math.max(realms.year, resolved.snapshots[0].startYear), resolved.snapshots[0].endYear),
            }
          : null)
      const nearest = !target && resolved.nearestSnapshot
        ? {
            id: resolved.nearestSnapshot.id,
            name: resolved.nearestSnapshot.name,
            year: resolved.nearestSnapshot.year,
            startYear: resolved.nearestSnapshot.startYear,
            endYear: resolved.nearestSnapshot.endYear,
            direction: resolved.nearestSnapshot.direction,
          }
        : null
      return {
        realm: target?.name ?? realms.realm,
        target,
        ...(nearest ? { nearestTarget: nearest } : {}),
        mapReady: true,
      }
    } catch (error) {
      if (error?.resourceFailure || error?.requestProblem?.code === 'atlas-preparing') {
        return { realm: realms.realm, target: null, mapReady: false }
      }
      throw error
    }
  }

  /**
   * Unified Reign Mode context for a ruler and optional office: stitched reign span & titles,
   * predecessor/successor, normalized house & biographical places, linked books, and Cliopatria
   * border snapshots + capitals across the reign when querying Earth and the world history atlas is ready.
   */
  async reign({ personId, officeId = '', worldId: rawWorldId = 'earth', worldAtlasService = this.worldAtlasService, signal } = {}) {
    const worldId = resolveWorldOption(rawWorldId)
    const pack = await this.#pack(worldId)
    if (!pack) return null
    const resolvedPersonId = worldId === 'earth' ? normalizeEarthPersonId(personId) : personId
    const base = reignContext(pack, resolvedPersonId, officeId)
    if (!base) return null
    const books = await this.bookPeopleOf(resolvedPersonId, { worldId })
    const { realmQuery, concurrentRealmQueries = [], ...payload } = base

    if (worldId !== 'earth') {
      return {
        ...payload,
        worldId,
        realm: realmQuery
          ? {
              wikidataId: null,
              realmId: realmQuery.wikidataIds[0] ?? null,
              name: realmQuery.realm,
              initialTarget: null,
              snapshots: [],
              capitals: [],
            }
          : null,
        otherRealms: [],
        books,
        mapReady: true,
      }
    }

    if (!realmQuery) {
      const placeBounds = officePlaceBounds(pack, payload.office.id, resolvedPersonId)
      return {
        ...payload,
        realm: placeBounds
          ? {
              wikidataId: null,
              name: payload.office.label,
              initialTarget: null,
              snapshots: [],
              capitals: [],
              cameraBounds: placeBounds,
            }
          : null,
        otherRealms: [],
        books,
        mapReady: true,
      }
    }
    if (!worldAtlasService) {
      return {
        ...payload,
        realm: {
          wikidataId: realmQuery.wikidataIds[0] ?? null,
          name: realmQuery.realm,
          initialTarget: null,
          snapshots: [],
          capitals: [],
        },
        otherRealms: [],
        books,
        mapReady: false,
      }
    }

    try {
      const deathYear = Number.isSafeInteger(payload.person.died?.year) ? payload.person.died.year : null
      const primary = await this.#resolveRealmQuery(pack, resolvedPersonId, realmQuery, worldAtlasService, {
        signal,
        includeNearest: true,
        deathYear,
      })
      const matchedSnapshot = primary.initialTarget
        ? primary.snapshots.find((snapshot) => snapshot.id === primary.initialTarget.id)
        : primary.snapshots[0]
      const primaryWikidataId = matchedSnapshot?.wikidataId ?? realmQuery.wikidataIds[0] ?? null

      // Resolve concurrent realms held by the same monarch during this reign, deduplicating
      // against the primary realm (by Wikidata ID and polygon snapshot ID) and capping at 6.
      const MAX_CONCURRENT_REALMS = 6
      const seenOfficeIds = new Set([payload.office.id])
      const seenSnapshotIds = new Set(primary.snapshots.map((snapshot) => snapshot.id))
      const seenWikidataIds = new Set(
        [primaryWikidataId, ...primary.snapshots.map((snapshot) => snapshot.wikidataId)].filter(Boolean),
      )
      const otherRealms = []

      for (const concurrent of concurrentRealmQueries) {
        if (otherRealms.length >= MAX_CONCURRENT_REALMS) break
        if (seenOfficeIds.has(concurrent.officeId)) continue
        if (concurrent.wikidataIds.length > 0 && concurrent.wikidataIds.every((id) => seenWikidataIds.has(id))) {
          continue
        }
        const resolved = await this.#resolveRealmQuery(pack, resolvedPersonId, concurrent, worldAtlasService, {
          signal,
          includeNearest: false,
          deathYear,
        })
        const distinctSnapshots = resolved.snapshots.filter((snapshot) => !seenSnapshotIds.has(snapshot.id))
        if (distinctSnapshots.length === 0) continue
        const targetSnapshot = resolved.initialTarget
          ? distinctSnapshots.find((snapshot) => snapshot.id === resolved.initialTarget.id) ?? distinctSnapshots[0]
          : distinctSnapshots[0]
        const resolvedWikidataId = targetSnapshot?.wikidataId ?? concurrent.wikidataIds[0] ?? null
        const allWikidataSeen = distinctSnapshots.every((snapshot) => snapshot.wikidataId && seenWikidataIds.has(snapshot.wikidataId))
        if (allWikidataSeen && resolvedWikidataId && seenWikidataIds.has(resolvedWikidataId)) continue

        seenOfficeIds.add(concurrent.officeId)
        for (const snapshot of distinctSnapshots) {
          seenSnapshotIds.add(snapshot.id)
          if (snapshot.wikidataId) seenWikidataIds.add(snapshot.wikidataId)
        }
        if (resolvedWikidataId) seenWikidataIds.add(resolvedWikidataId)

        otherRealms.push({
          officeId: concurrent.officeId,
          officeLabel: concurrent.officeLabel,
          name: targetSnapshot?.name ?? resolved.initialTarget?.name ?? concurrent.realm,
          wikidataId: resolvedWikidataId,
          ...(concurrent.start ? { start: concurrent.start } : {}),
          ...(concurrent.end ? { end: concurrent.end } : {}),
          snapshots: distinctSnapshots,
        })
      }

      const nearestSnapshot = primary.snapshots.length === 0 ? (primary.nearestSnapshot ?? null) : null
      const nearestMappedRuler = nearestSnapshot
        ? findNearestMappedRuler(pack, payload.office.id, resolvedPersonId, nearestSnapshot)
        : null
      const cameraBounds = primary.snapshots.length === 0
        ? (nearestSnapshot?.bbox ?? officePlaceBounds(pack, payload.office.id, resolvedPersonId) ?? null)
        : null

      return {
        ...payload,
        realm: {
          wikidataId: primaryWikidataId,
          name: primary.initialTarget?.name ?? realmQuery.realm,
          initialTarget: primary.initialTarget,
          snapshots: primary.snapshots,
          capitals: primary.capitals,
          ...(nearestSnapshot ? { nearestSnapshot } : {}),
          ...(nearestMappedRuler ? { nearestMappedRuler } : {}),
          ...(cameraBounds ? { cameraBounds } : {}),
        },
        otherRealms,
        books,
        mapReady: true,
      }
    } catch (error) {
      if (error?.resourceFailure || error?.requestProblem?.code === 'atlas-preparing') {
        return {
          ...payload,
          realm: {
            wikidataId: realmQuery.wikidataIds[0] ?? null,
            name: realmQuery.realm,
            initialTarget: null,
            snapshots: [],
            capitals: [],
          },
          otherRealms: [],
          books,
          mapReady: false,
        }
      }
      throw error
    }
  }

  /** The families the installed books record, per book, for the Lineage home. */
  async bookFamilies(query, options = {}) {
    const worldId = resolveWorldOption(options)
    const index = await this.#bookIndex(worldId)
    const pack = await this.#pack(worldId)
    return { books: bookFamilies(index, { query }), packPeople: pack ? Object.keys(pack.people).length : 0 }
  }

  /**
   * What lineage knows of one person a book names: their kin in the books, and, only when a
   * source ties them to a canonical entity the installed pack holds, that entity's offices. Null
   * when no installed book names the id.
   */
  async bookPerson(entityId, options = {}) {
    const requestedWorldId = resolveWorldOption(options)
    let index = await this.#bookIndex(requestedWorldId)
    let found = bookPerson(index, entityId)
    let activeWorldId = requestedWorldId
    if (!found && requestedWorldId === 'earth') {
      const workId = typeof entityId === 'string' ? entityId.split(':')[0] : ''
      const corpusEntry = workId ? getWorkCorpusEntry(workId) : null
      if (corpusEntry?.worldId && corpusEntry.worldId !== 'earth') {
        activeWorldId = corpusEntry.worldId
        index = await this.#bookIndex(activeWorldId)
        found = bookPerson(index, entityId)
      }
    }
    if (!found) return null

    const itemWorldId = found.item ? (worldIdOfEntityId(found.item) ?? activeWorldId) : activeWorldId
    const pack = found.item ? await this.#pack(itemWorldId) : null
    const lineageInstalled = pack !== null
      || (itemWorldId === 'earth' && (await this.resourceStore?.readActiveManifest?.(LINEAGE_RESOURCE_ID)) !== null)
    const inPack = Boolean(pack && Object.hasOwn(pack.people, found.item))
    // A person the Earth pack does not hold may still be one Wikidata describes (generals, writers, ministers).
    const notable = itemWorldId === 'earth' && found.item && !inPack ? notablePerson(found.item) : null
    // Kin the pack records for a person a source ties to it, beyond what the book itself says.
    const known = new Set([...found.parents, ...found.children, ...found.partners, ...found.siblings].map((relative) => index.people.get(relative.id)?.item).filter(Boolean))
    const packPerson = inPack ? lineagePerson(pack, found.item) : null
    const packPersonSiblings = packPerson ? packSiblings(pack, found.item, packPerson.parents.map((parent) => parent.id)) : []
    const beyond = (relatives) => relatives
      .filter((relative) => !known.has(relative.id))
      .map((relative) => {
        const match = resolveBookMatch(index, relative.id, found.workId)
        return match ? { ...relative, bookEntityId: match.id, workId: match.workId } : relative
      })
    const reign = inPack ? reignContext(pack, found.item) : null
    const primaryOffice = reign
      ? {
          id: reign.office.id,
          label: reign.office.label,
          ...(reign.reign.start ? { start: reign.reign.start } : {}),
          ...(reign.reign.end ? { end: reign.reign.end } : {}),
        }
      : undefined
    const resolvedSex = packPerson?.sex ?? found.sex
    return {
      ...found,
      ...(resolvedSex ? { sex: resolvedSex } : {}),
      ...(packPerson?.label && packPerson.label !== found.label ? { packLabel: packPerson.label } : {}),
      wikidataKin: packPerson
        ? {
            parents: beyond(packPerson.parents),
            children: beyond(packPerson.children),
            partners: beyond(packPerson.partners),
            siblings: beyond(packPersonSiblings),
          }
        : { parents: [], children: [], partners: [], siblings: [] },
      inPack,
      lineageInstalled,
      offices: packPerson?.offices ?? [],
      ...(primaryOffice ? { primaryOffice } : {}),
      ...(packPerson?.born ?? notable?.born ? { born: packPerson?.born ?? notable.born } : {}),
      ...(packPerson?.died ?? notable?.died ? { died: packPerson?.died ?? notable.died } : {}),
      ...(packPerson?.birthplace ? { birthplace: packPerson.birthplace } : {}),
      ...(packPerson?.deathplace ? { deathplace: packPerson.deathplace } : {}),
      houses: packPerson?.houses ?? [],
      ...(packPerson?.primaryHouse ? { primaryHouse: packPerson.primaryHouse } : {}),
      ...(packPerson?.referenceUrl ? { referenceUrl: packPerson.referenceUrl } : {}),
      ...(packPerson?.summary ? { summary: packPerson.summary } : {}),
      ...(packPerson?.source ? { source: packPerson.source } : {}),
      ...(itemWorldId !== 'earth' ? { worldId: itemWorldId } : {}),
      ...(notable ? { notable: { ...(notable.description ? { description: notable.description } : {}), wikidata: notable.wikidata, ...(notable.wikipedia ? { wikipedia: notable.wikipedia } : {}) } } : {}),
      // The line to open: the lineage pack tree when it holds this person, else the books' own.
      treePerson: inPack ? found.item : found.id,
      hasTree: inPack || found.parents.length + found.children.length + found.partners.length + found.siblings.length > 0,
    }
  }

  /** The book people a canonical entity item stands for, by the sources' own word. */
  async bookPeopleOf(item, options = {}) {
    const worldId = resolveWorldOption(options)
    const lookupItem = worldId === 'earth' ? (legacyQidOf(item) ?? item) : (normalizeCanonicalEntityId(item) ?? item)
    return bookPeopleOfItem(await this.#bookIndex(worldId), lookupItem)
  }

  async succession(officeId, range, options = {}) {
    const worldId = resolveWorldOption(options)
    const pack = await this.#pack(worldId)
    return pack ? officeSuccession(pack, officeId, range) : null
  }

  async realms(personId, officeId, options = {}) {
    const worldId = resolveWorldOption(options)
    const pack = await this.#pack(worldId)
    const resolvedPersonId = worldId === 'earth' ? normalizeEarthPersonId(personId) : personId
    return pack ? personRealms(pack, resolvedPersonId, officeId) : null
  }

  async person(personId, options = {}) {
    const worldId = resolveWorldOption(options)
    const pack = await this.#pack(worldId)
    const resolvedPersonId = worldId === 'earth' ? normalizeEarthPersonId(personId) : personId
    const found = pack ? lineagePerson(pack, resolvedPersonId) : null
    if (!found) return null
    const siblings = packSiblings(pack, resolvedPersonId, found.parents.map((parent) => parent.id))
    return { ...found, siblings, books: await this.bookPeopleOf(resolvedPersonId, { worldId }) }
  }

  // The kinship a book's own graph records for a Work: the same edge kinds as the pack.
  async workEdges(workId) {
    const entry = getWorkCorpusEntry(workId)
    if (!entry?.graph) return []
    return lineageEdgesFromGraph(await this.graphService.corpusGraph(entry.id))
  }
}
