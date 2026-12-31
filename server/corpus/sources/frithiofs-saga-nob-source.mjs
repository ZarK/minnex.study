// Pinned heimskringla.no MediaWiki API revision for Sagaen om Fridtjov den frøkne (Alexander Bugge, 1901, Norwegian Bokmål/Riksmål).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["text", "https://heimskringla.no/api.php?action=query&revids=80258&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 50954, "dcf8142842d82fb02a519fcf2e563410e4f0bb3dd4f198886e10ab2222fb5aca", "80258"],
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
