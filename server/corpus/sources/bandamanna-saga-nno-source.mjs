// Pinned heimskringla.no MediaWiki API revision for Soga um Ofeig den sløge (Gustav Indrebø, 1920, Norwegian Nynorsk).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["text", "https://heimskringla.no/api.php?action=query&revids=32636&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 63539, "2c226def89ed750808af4d78374de4aacb93187efcb1a4d030ac41efbd6f248c", "32636"],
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
