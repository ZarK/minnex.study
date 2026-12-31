// Pinned heimskringla.no MediaWiki API revision for Sagaen om Gunlaug Ormstunge (Charles Kent, 1928, Norwegian Bokmål).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["text", "https://heimskringla.no/api.php?action=query&revids=47211&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 63985, "7197a8d22262c2501fe88d2cccc6f4649854b06b83cc42837262f3dbcbba3091", "47211"],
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
