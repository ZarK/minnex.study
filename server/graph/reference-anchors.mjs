// The reference-anchors batch composition behind GET /api/graph/reference-anchors: for each
// canonical address of a reference list / Study List row, whether that passage is anchored on the
// map (installed places with real coordinates -- the map-pin badge) and in time (a dated event
// that directly cites the address -- the clock badge). This is the one seam where the two established
// resolutions are composed: places come from the SAME AtlasService#placesForReference the atlas
// places route serves, and the dated event comes from GraphService#datedEventsCovering (the pure
// coveringDatedEvents contract in graph-service.mjs). Nothing here resolves geography or dates of
// its own -- an address neither mechanism anchors honestly stays { address, placeCount: 0 }.
//
// Composed in server/study-server.mjs (the only place both services live), never inside either
// service: GraphService stays free of atlas imports and vice versa, mirroring how corpus-service
// receives graph lookups by injection rather than by import.

// One request resolves at most this many distinct addresses -- the same ceiling as the graph
// scope cap (DEFAULT_SCOPE_CAP): a longer list is paged by the client into further requests, so
// no single request fans out into thousands of place lookups.
export const ANCHOR_REFS_CAP = 200

// Parses the route's `refs` query parameter (comma-separated canonical addresses). Empty entries
// are dropped and duplicates collapse to one (the response is keyed by address, so a duplicate
// could only produce a duplicate row); no address at all, or more than ANCHOR_REFS_CAP distinct
// addresses, is the caller's error -- reported honestly rather than silently truncated.
export function parseAnchorRefs(raw) {
  const addresses = []
  const seen = new Set()
  for (const part of String(raw ?? '').split(',')) {
    const address = part.trim()
    if (!address || seen.has(address)) continue
    seen.add(address)
    addresses.push(address)
  }
  if (addresses.length === 0) {
    return { ok: false, message: 'reference-anchors requires refs to contain at least one canonical address.' }
  }
  if (addresses.length > ANCHOR_REFS_CAP) {
    return { ok: false, message: `reference-anchors accepts at most ${ANCHOR_REFS_CAP} distinct addresses per request.` }
  }
  return { ok: true, addresses }
}

// Resolves the anchors for a parsed address list, in request order. `placeCount`/`placeIds` count
// only places with real installed coordinates: the badge means "appears on the map", and a
// literary or unlocated place (geometry null, e.g. Eden, or the Lotus Eaters' land) honestly does
// not appear there -- spec 4's no-invented-location rule extends to the badge. `event` is present
// only when a dated event covers the address (GraphService#datedEventsCovering's contract), and an
// unknown corpus rejects there with the same 404-shaped problem every sibling graph route uses.
export async function resolveReferenceAnchors({ graphService, atlasService }, corpusId, addresses) {
  const eventByAddress = await graphService.datedEventsCovering(corpusId, addresses)
  const anchors = []
  for (const address of addresses) {
    const places = await atlasService.placesForReference(corpusId, address)
    const located = places.filter((place) => place.geometry)
    const anchor = { address, placeCount: located.length }
    if (located.length > 0) anchor.placeIds = located.map((place) => place.id)
    const event = eventByAddress.get(address)
    if (event) anchor.event = event
    anchors.push(anchor)
  }
  return anchors
}
