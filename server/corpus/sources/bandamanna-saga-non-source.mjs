// Pinned heimskringla.no MediaWiki API revision for Bandamanna saga (Gustav Indrebø, Cod. Reg. 2845, 1920, Old Norse).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["text", "https://heimskringla.no/api.php?action=query&revids=37263&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 73819, "7fa0f39f690d731166256c68a3140fff46a382fafbd4022398c29fb687a80902", "37263"],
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
