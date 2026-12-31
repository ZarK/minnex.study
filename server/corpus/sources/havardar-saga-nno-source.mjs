// Pinned heimskringla.no MediaWiki API revision for Soga um Håvard Isfjording (Matias Skard, 1907 / 2nd ed. 1930, Norwegian Nynorsk).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["text", "https://heimskringla.no/api.php?action=query&revids=27398&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 94477, "9b97259e2744817b4871d7aabc8c1703b8aea00ea0c74ae8fe8f8516ea891fa9", "27398"],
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
