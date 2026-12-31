// Pinned heimskringla.no MediaWiki API revision for Soga um Hønse-Tore (Tønnes Braasten, 1909, Norwegian Nynorsk).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["text", "https://heimskringla.no/api.php?action=query&revids=30774&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 55075, "71647ec4675ec79905312aac59211438f29938b5ab890e98f0252b9efec690c3", "30774"],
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
