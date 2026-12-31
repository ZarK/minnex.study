// Pinned heimskringla.no MediaWiki API revision for Soga um Gunnlaug Ormstunga (Matias Skard, 1902, Norwegian Nynorsk).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["text", "https://heimskringla.no/api.php?action=query&revids=47212&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 56171, "0b3b1e4cc37a23110511b2423c891bebf9ed3c2a2127e49b6fb2e9958cf2f2ab", "47212"],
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
