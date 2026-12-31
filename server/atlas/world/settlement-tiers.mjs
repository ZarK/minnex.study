// How large a settlement was in one year, in the few plain steps the map draws (the Copperplate
// marks) and the List names. A tier is read from the year's own published population estimates
// and nothing else:
//
//   great  among the twenty largest settlements of the year, with at least a quarter of the
//          people of that year's largest one (Beijing in 1500, so 168,000 and up), so a year with
//          one giant and a crowd of small towns names only the giant as great
//   city   among the 150 largest of the year
//   town   any other settlement with a published estimate for the year
//   place  a settlement known to exist that year with no published size; it is never guessed
//
// Being a capital is told apart separately (the one capital rule in world-atlas-worker.mjs): a
// capital keeps its own tier, and the map draws its capital mark over it.

export const GREAT_CITY_MAX_RANK = 20
export const GREAT_CITY_MIN_SHARE = 0.25
export const CITY_MAX_RANK = 150

export const SETTLEMENT_TIERS = ['great', 'city', 'town', 'place']

export function settlementTier({ globalRank, population, largestPopulation }) {
  if (!Number.isInteger(globalRank) || globalRank < 1 || !Number.isFinite(population) || population < 0) return 'place'
  if (
    globalRank <= GREAT_CITY_MAX_RANK
    && Number.isFinite(largestPopulation)
    && largestPopulation > 0
    && population >= largestPopulation * GREAT_CITY_MIN_SHARE
  ) return 'great'
  if (globalRank <= CITY_MAX_RANK) return 'city'
  return 'town'
}

// The order in which settlements claim the map's room: capitals, then great cities, cities,
// towns and places, each largest first, and a settlement with no published size after every one
// of its class that has one. Smaller wins. The tiles keep this order when a view holds more than
// its share, and the map places names in it, so a capital is never dropped for a town.
const CLASS_ORDER = { capital: 0, great: 1, city: 2, town: 3, place: 4 }
const CLASS_STEP = 1_000_000
const UNRANKED = CLASS_STEP - 1

export function settlementMapPriority({ isCapital, tier, globalRank }) {
  const markClass = isCapital ? 'capital' : (CLASS_ORDER[tier] === undefined ? 'place' : tier)
  const rank = Number.isInteger(globalRank) && globalRank > 0 ? Math.min(globalRank, UNRANKED - 1) : UNRANKED
  return CLASS_ORDER[markClass] * CLASS_STEP + rank
}

// The closest whole zoom a settlement first appears at. Capitals, great cities and cities show
// from the whole world on (the world view names only capitals and great cities; cities are
// drawn as small discs); towns come in with the regional view, the larger first; a place with
// no recorded size waits for a close view. Natural Earth's own zoom for a present-day place
// can bring it in earlier, never later.
export function settlementMinZoom({ isCapital, tier, globalRank, sourceMinZoom = null, populationSourceId = null }) {
  let derived
  if (isCapital || tier === 'great' || tier === 'city') derived = 0
  else if (tier === 'town' && Number.isInteger(globalRank) && globalRank <= 500) derived = 4
  else if (tier === 'town' && Number.isInteger(globalRank) && globalRank <= 2_000) derived = 5
  else if (tier === 'town') derived = 6
  else derived = 7
  return populationSourceId === 'natural-earth-populated-places' && Number.isFinite(sourceMinZoom)
    ? Math.min(derived, Math.max(0, sourceMinZoom))
    : derived
}
