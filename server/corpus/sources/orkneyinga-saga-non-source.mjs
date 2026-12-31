// Pinned heimskringla.no MediaWiki API revision for Orkneyinga saga (Guðbrandur Vigfússon and Carl Richard Unger, Flateyjarbók, 1860–1868, Old Norse).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["text", "https://heimskringla.no/api.php?action=query&revids=54832&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 350624, "808fc5f9b43e3e59679cae604feb4598031adba4934d6a2f6b64373fd55edbfc", "54832"],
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
