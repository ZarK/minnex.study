// Pinned heimskringla.no MediaWiki API revision for Soga um Øyrbyggjerne (Jakob Sverdrup, 1912, Norwegian Nynorsk).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["text", "https://heimskringla.no/api.php?action=query&revids=27327&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 264579, "fa0353118508e592cc021cf4f0409b77a457e7b07176a0c717ce8e08a8f14b5c", "27327"],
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
