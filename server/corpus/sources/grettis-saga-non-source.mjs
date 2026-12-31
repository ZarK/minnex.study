// Pinned heimskringla.no MediaWiki API revision for Grettis saga (Gísli Magnússon and Gunnlaugur Þórðarson, 1859, Old Norse).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["text", "https://heimskringla.no/api.php?action=query&revids=35933&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 401923, "ae27b03e9fa175de3b66ce8e3a7971f2ff04c240c1f1b218a367f4ab529f2754", "35933"],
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
