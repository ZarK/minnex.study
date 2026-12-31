// Chooses the illustration a place's card shows from the city and settlement art pack, from the
// pack's own reviewed tables only: a style (a building tradition and its era) and, within that
// style, the drawing for the place's size in the year shown.
//
// The style comes from one of two reviewed sources, in this order:
//   1. a reviewed row for the place itself, for the years it covers;
//   2. a reviewed row for a realm the place lies within in that year (the Roman Empire, the
//      Mongol Empire), but only for a place the pack reviews in that same building tradition in
//      other years. Each realm row's own review keeps the realm's other places neutral ("culturally
//      distinct places remain neutral without a reviewed exact row", "unmapped local traditions
//      remain neutral"), and the pack names no place as sharing the realm's tradition except
//      through a reviewed row for it. So a realm row carries a place's reviewed tradition across
//      the realm's years (Rome's Greco-Roman row for 100 CE across the Roman Empire's), and never
//      gives a city a tradition the pack has not reviewed it in: Kaifeng, Baghdad or Samarkand
//      under the Mongols get no steppe camp.
// A reviewed hold for the place ("no style for these years") wins over both, two different
// styles for the same place and year cancel each other, and a place with no reviewed row gets no
// style: a culture is never guessed from a name, a coordinate, a realm, or a neighbour.
//
// The size comes from the place's recorded population for the year (the same figure its card
// shows), or the pack's own size for that row. A place with no recorded size gets no drawing,
// because the size would be a guess too.
//
// Pure and dependency-free so it can be tested directly with records from the pack.

export const SETTLEMENT_ART_SIZE_CLASSES = Object.freeze(['farmstead', 'hamlet', 'village', 'town', 'city', 'metropolis'])

// Population thresholds for the six drawn sizes (people living there in the year).
export const SETTLEMENT_ART_SIZE_THRESHOLDS = Object.freeze([
  Object.freeze({ sizeClass: 'metropolis', minimum: 250_000 }),
  Object.freeze({ sizeClass: 'city', minimum: 50_000 }),
  Object.freeze({ sizeClass: 'town', minimum: 10_000 }),
  Object.freeze({ sizeClass: 'village', minimum: 2_000 }),
  Object.freeze({ sizeClass: 'hamlet', minimum: 250 }),
  Object.freeze({ sizeClass: 'farmstead', minimum: 0 }),
])

const SIZE_SET = new Set(SETTLEMENT_ART_SIZE_CLASSES)
// Only exact shared identifiers join a reviewed row to a place under another key.
const JOINING_IDENTITY_SYSTEMS = new Set(['wikidata', 'pleiades'])
// Reviewed decisions that keep a place without a style for their years.
const HOLD_DECISIONS = new Set(['neutral-family', 'neutral-no-point'])

export function settlementArtSizeClass(population) {
  if (typeof population !== 'number' || !Number.isFinite(population) || population < 0) return null
  return SETTLEMENT_ART_SIZE_THRESHOLDS.find((threshold) => population >= threshold.minimum).sizeClass
}

export function settlementPortraitAssetKey(family, era, sizeClass) {
  return `settlement-portrait.${family}.${era}.${sizeClass}`
}

// review: { eraBands, settlementMappings, territoryMappings, decorRules } as read from the pack
// (readSettlementArtReview), and portraitKeys: the inspector portraits the pack holds.
export function createSettlementArtStyles({ eraBands = [], settlementMappings = [], territoryMappings = [], decorRules = [] }, portraitKeys) {
  const available = portraitKeys instanceof Set ? portraitKeys : new Set(portraitKeys ?? [])
  const bandsByFamily = groupBy(eraBands, (band) => band.family)
  const eraKeys = new Set(eraBands.map((band) => `${band.family}\u0000${band.era}`))
  const mappingsByKey = groupBy(settlementMappings, (mapping) => mapping.settlementKey)
  const holdsByKey = groupBy(
    decorRules.filter((rule) => rule.kind === undefined && HOLD_DECISIONS.has(rule.decision) && typeof rule.settlementKey === 'string'),
    (rule) => rule.settlementKey,
  )
  // The exact identifiers each reviewed place is known by, so a place the map keeps under
  // another key (a Wikidata or Pleiades id it shares) still finds its rows.
  const identitiesByKey = new Map()
  for (const mapping of settlementMappings) {
    const identities = identitiesByKey.get(mapping.settlementKey) ?? new Set()
    for (const identity of mapping.identityIds ?? []) {
      const system = String(identity).split(':', 1)[0]
      if (JOINING_IDENTITY_SYSTEMS.has(system)) identities.add(String(identity))
    }
    identitiesByKey.set(mapping.settlementKey, identities)
  }

  const reviewedKeysFor = (settlement) => {
    const own = new Set((settlement.identities ?? [])
      .filter((identity) => JOINING_IDENTITY_SYSTEMS.has(identity.system))
      .map((identity) => `${identity.system}:${identity.value}`))
    const keys = new Set()
    for (const key of new Set([...mappingsByKey.keys(), ...holdsByKey.keys()])) {
      if (key === settlement.key || [...(identitiesByKey.get(key) ?? [])].some((identity) => own.has(identity))) keys.add(key)
    }
    return [...keys]
  }

  // The building traditions the pack reviews a place in, in any year.
  const reviewedFamiliesFor = (keys) => new Set(keys.flatMap((key) => mappingsByKey.get(key) ?? []).map((mapping) => mapping.family))

  // The realm rows that could style a place in a year: none while a hold or a reviewed row of its
  // own covers the year, and otherwise only the rows in a tradition the pack reviews it in.
  const realmRowsFor = (keys, year) => {
    if (keys.some((key) => activeRows(holdsByKey.get(key), year).length > 0 || activeRows(mappingsByKey.get(key), year).length > 0)) return []
    const families = reviewedFamiliesFor(keys)
    return families.size === 0 ? [] : territoryMappings.filter((mapping) => activeAt(mapping, year) && families.has(mapping.family))
  }

  return {
    // The realm identities that could style this place in the year: its realms need looking up
    // only when there are any, which for nearly every place there are not.
    realmIdentitiesFor(settlement, year) {
      const active = settlement && typeof settlement.key === 'string' && Number.isSafeInteger(year)
        ? realmRowsFor(reviewedKeysFor(settlement), year)
        : []
      return {
        wikidataIds: unique(active.map((mapping) => mapping.wikidataId)),
        seshatIds: unique(active.map((mapping) => mapping.seshatId)),
        sourceRecords: active
          .filter((mapping) => mapping.sourceId && Number.isSafeInteger(mapping.sourceRecord))
          .map((mapping) => ({ sourceId: mapping.sourceId, sourceRecord: mapping.sourceRecord })),
      }
    },

    // settlement: { key, identities: [{ system, value }] }; population: the recorded population
    // for the year or null; realms: the realms the place lies within in that year.
    portraitFor({ settlement, year, population = null, realms = [] }) {
      if (!settlement || typeof settlement.key !== 'string' || !Number.isSafeInteger(year)) {
        return unstyled('no-style')
      }
      const keys = reviewedKeysFor(settlement)
      // A place the pack holds back from its own reviewed art still gets the generic art of its
      // region below, until it has art of its own.

      const exact = keys.flatMap((key) => activeRows(mappingsByKey.get(key), year))
      let mapping = null
      let realm = null
      if (exact.length > 0) {
        if (new Set(exact.map(styleIdentity)).size > 1) return unstyled('ambiguous')
        mapping = exact[0]
      } else {
        const matches = []
        const rows = realmRowsFor(keys, year)
        for (const candidate of realms ?? []) {
          for (const row of rows) {
            if (sameRealm(candidate, row)) matches.push({ row, realm: candidate })
          }
        }
        if (new Set(matches.map((match) => styleIdentity(match.row))).size > 1) return unstyled('ambiguous')
        if (matches.length > 0) {
          mapping = matches[0].row
          realm = matches[0].realm
        }
      }
      // A place the pack does not review gets the tradition of its region in that year: the
      // first whose era band covers the year, else the region's band nearest in time.
      let regional = false
      if (!mapping) {
        const traditions = regionalTraditions(settlement.longitude, settlement.latitude)
        const bands = traditions.flatMap((entry, order) => {
          const [family, arrival] = entry.split('@')
          const from = arrival ? Number(arrival) : null
          return (bandsByFamily.get(family) ?? [])
            .filter((band) => from === null || band.endYear === null || band.endYear >= from)
            .map((band) => ({ ...band, startYear: from === null ? band.startYear : Math.max(band.startYear ?? from, from), order }))
        })
        const covering = bands.filter((band) => activeAt(band, year)).sort((left, right) => left.order - right.order)[0]
        // Between bands, the tradition that came before carries on; before the first, the first.
        const before = bands.filter((band) => band.endYear !== null && band.endYear < year).sort((left, right) => right.endYear - left.endYear)[0]
        const after = bands.filter((band) => (band.startYear ?? -Infinity) > year).sort((left, right) => left.startYear - right.startYear)[0]
        const nearest = covering ?? before ?? after
        if (!nearest) return unstyled('no-style')
        mapping = { family: nearest.family, era: nearest.era, sourceIds: nearest.sourceIds ?? [] }
        regional = true
      }

      const family = mapping.family
      const era = mapping.era && eraKeys.has(`${family}\u0000${mapping.era}`)
        ? mapping.era
        : activeRows(bandsByFamily.get(family), year)[0]?.era ?? null
      if (!era) return unstyled('no-era')

      const overridden = SIZE_SET.has(mapping.sizeOverride) ? mapping.sizeOverride : null
      const counted = settlementArtSizeClass(population)
      // A place with no recorded size that year is drawn as a village.
      const sizeClass = overridden ?? counted ?? 'village'
      const style = { family, era, basis: regional ? 'region' : realm ? 'realm' : 'place' }
      const assetKey = settlementPortraitAssetKey(family, era, sizeClass)
      if (!available.has(assetKey)) return unstyled('no-image', style)
      return {
        status: 'styled',
        assetKey,
        family,
        era,
        sizeClass,
        sizeBasis: overridden ? 'size-override' : counted ? 'population' : 'unrecorded',
        basis: style.basis,
        realm: realm ? { name: realm.name ?? null, wikidataId: realm.wikidataId ?? null } : null,
        sourceIds: unique([...(mapping.sourceIds ?? []), ...eraSourceIds(bandsByFamily.get(family), era)]),
        note: typeof mapping.note === 'string' && mapping.note !== '' ? mapping.note : null,
      }
    },
  }
}

// The building traditions an illustration may show for a place the pack does not review, by
// where it lies: a presentation rule for the card's drawing, never a claim about the place.
// Earlier traditions come first; the pack's era bands decide which one a year falls in, and
// "family@year" holds a tradition back in that region until the year it arrived there.
const REGIONAL_TRADITIONS = [
  { west: 4, east: 32, south: 55, north: 72, families: ['norse', 'high-medieval-european', 'early-modern-european', 'industrial', 'modern'] },
  { west: 24, east: 34.25, south: 22, north: 32, families: ['egyptian', 'greco-roman', 'islamic-medina@641', 'industrial', 'modern'] },
  { west: 34, east: 40, south: 29, north: 37.5, families: ['levantine', 'greco-roman', 'islamic-medina@636', 'industrial', 'modern'] },
  { west: 40, east: 49, south: 29, north: 38, families: ['mesopotamian', 'persian-central-asian', 'islamic-medina@637', 'industrial', 'modern'] },
  { west: 49, east: 75, south: 25, north: 45, families: ['persian-central-asian', 'islamic-medina@651', 'industrial', 'modern'] },
  { west: 45, east: 120, south: 45, north: 55, families: ['steppe', 'industrial', 'modern'] },
  { west: -18, east: 24, south: 20, north: 37.5, families: ['greco-roman', 'islamic-medina@700', 'industrial', 'modern'] },
  { west: 26, east: 45, south: 36, north: 43, families: ['greco-roman', 'islamic-medina@1453', 'industrial', 'modern'] },
  { west: -25, east: 45, south: 35, north: 72, families: ['greco-roman', 'high-medieval-european', 'early-modern-european', 'industrial', 'modern'] },
  { west: -18, east: 40, south: 0, north: 20, families: ['sahel', 'industrial', 'modern'] },
  { west: 10, east: 52, south: -35, north: 12, families: ['east-southern-african', 'industrial', 'modern'] },
  { west: 60, east: 92, south: 5, north: 36, families: ['south-asian', 'islamic-medina@1206', 'industrial', 'modern'] },
  { west: 92, east: 142, south: -11, north: 23, families: ['southeast-asian', 'industrial', 'modern'] },
  { west: 92, east: 150, south: 18, north: 55, families: ['east-asian', 'industrial', 'modern'] },
  { west: -118, east: -77, south: 8, north: 25, families: ['mesoamerican', 'early-modern-european', 'industrial', 'modern'] },
  { west: -82, east: -34, south: -56, north: 13, families: ['andean', 'early-modern-european', 'industrial', 'modern'] },
  { west: -170, east: -50, south: 25, north: 72, families: ['industrial', 'modern'] },
  { west: 110, east: 180, south: -50, north: 0, families: ['oceanian', 'industrial', 'modern'] },
  { west: -180, east: -120, south: -50, north: 25, families: ['oceanian', 'industrial', 'modern'] },
]

export function regionalTraditions(longitude, latitude) {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return []
  return REGIONAL_TRADITIONS.find((region) => longitude >= region.west && longitude <= region.east
    && latitude >= region.south && latitude <= region.north)?.families ?? []
}

function unstyled(reason, extra = {}) {
  return { status: 'unstyled', reason, ...extra }
}

function styleIdentity(row) {
  return `${row.family}\u0000${row.era ?? ''}\u0000${row.sizeOverride ?? ''}`
}

function sameRealm(realm, mapping) {
  if (mapping.wikidataId && realm.wikidataId === mapping.wikidataId) return true
  if (mapping.seshatId && realm.seshatId === mapping.seshatId) return true
  return Boolean(mapping.sourceId && Number.isSafeInteger(mapping.sourceRecord)
    && realm.sourceId === mapping.sourceId && realm.sourceRecord === mapping.sourceRecord)
}

function eraSourceIds(bands, era) {
  return (bands ?? []).find((band) => band.era === era)?.sourceIds ?? []
}

function activeRows(rows, year) {
  return (rows ?? []).filter((row) => activeAt(row, year))
}

function activeAt(row, year) {
  return (row.startYear === null || row.startYear === undefined || row.startYear <= year)
    && (row.endYear === null || row.endYear === undefined || row.endYear >= year)
}

function groupBy(rows, keyFor) {
  const groups = new Map()
  for (const row of rows) {
    const key = keyFor(row)
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  for (const group of groups.values()) {
    group.sort((first, second) => (first.startYear ?? Number.MIN_SAFE_INTEGER) - (second.startYear ?? Number.MIN_SAFE_INTEGER))
  }
  return groups
}

function unique(values) {
  return [...new Set(values.filter((value) => typeof value === 'string' && value !== ''))]
}
