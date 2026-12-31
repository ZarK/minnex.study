// Pinned heimskringla.no MediaWiki API revision for Orknøyingasoga (Gustav Indrebø, 1929, Norwegian Nynorsk).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["text", "https://heimskringla.no/api.php?action=query&revids=54511&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 391613, "19dbe15b6b37ef7fd69ec4c79e401a5f24fb0c2a29128675e060a32896b690c4", "54511"],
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
