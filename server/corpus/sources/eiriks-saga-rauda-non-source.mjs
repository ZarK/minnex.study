// Pinned heimskringla.no MediaWiki API revision for Eiríks saga rauða (Finnur Jónsson and Eiríkur Jónsson, Hauksbók, 1892–1896, Old Norse).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["text", "https://heimskringla.no/api.php?action=query&revids=57149&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 75915, "0b397989aaaf7ec1e65a65b2c02aed67f461bf4f19e342601e789dffe8418df6", "57149"],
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
