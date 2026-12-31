// Pinned heimskringla.no MediaWiki API revision for Færeyinga saga (Guðbrandur Vigfússon and Carl Richard Unger, Flateyjarbók, 1860–1868, Old Norse).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["text", "https://heimskringla.no/api.php?action=query&revids=71171&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 159399, "ec1d84036baa47936c87c68908c2c4977d5863d129f34a162c269362f7c9d4a5", "71171"],
]

export const ASSETS = PINNED_FILES.map(([id, url, bytes, sha256, immutableRevision]) => ({
  id,
  name: id,
  kind: 'download',
  url,
  bytes,
  sha256,
  immutableRevision,
}))

export const DOWNLOAD_BYTES = ASSETS.reduce((total, asset) => total + asset.bytes, 0)
