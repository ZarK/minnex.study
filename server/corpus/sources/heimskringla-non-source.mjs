// Pinned heimskringla.no MediaWiki API revisions for Snorri Sturluson, Heimskringla (Finnur Jónsson, 1911/1925, Old Norse).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["preface", "https://heimskringla.no/api.php?action=query&revids=62239&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 7464, "d24470e9cdc66a7566ca8636ae4eb4b459da2a788f431b6c6a5118b85916d9e7", "62239"],
  ["ynglinga", "https://heimskringla.no/api.php?action=query&revids=63182&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 76319, "67665a3fa3b4b4d94c367edcc4db0477cdcad70c83ac946aad60fec013ac4f71", "63182"],
  ["halfdan-the-black", "https://heimskringla.no/api.php?action=query&revids=62602&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 14793, "0b8d223f127000bb69b3f02ee81eb529517fd8010cd2566010a4b19b7bc27031", "62602"],
  ["harald-harfager", "https://heimskringla.no/api.php?action=query&revids=58516&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 72321, "d4350ffa1a40fa01a168d9df253185f214f1d25255275f8624c484bee95db9b9", "58516"],
  ["hakon-the-good", "https://heimskringla.no/api.php?action=query&revids=63055&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 56543, "0a8bc8659f4c941191fad1d24e2d1b582413bf355b7f2f69f789d26e8dfc2602", "63055"],
  ["harald-grafeld", "https://heimskringla.no/api.php?action=query&revids=23009&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 31645, "97e00615bd3ef2efe7219d75f649e76878cb3eebe8fe2594c59a96faa16bad0c", "23009"],
  ["olaf-trygvason", "https://heimskringla.no/api.php?action=query&revids=81660&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 199137, "99bcd898c8bf242d4aacef1295452cd60f77c6d06a9adefcb8462df007b7ffca", "81660"],
  ["olaf-haraldson", "https://heimskringla.no/api.php?action=query&revids=82824&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 627320, "337202bbed3f2e22d9a9c80f20e2f67d9d6b45f091fdc32e80b9e024e0267ce6", "82824"],
  ["magnus-the-good", "https://heimskringla.no/api.php?action=query&revids=79874&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 65153, "6e69f7c6c40aea6b46952bcdb58ff4e39a471065683fad7a94a64e550340778b", "79874"],
  ["harald-hardrade", "https://heimskringla.no/api.php?action=query&revids=80241&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 170326, "7c127ea22c03281cc33d9c97966da33099b6e6abe5c35d3357ad56d3baa50f90", "80241"],
  ["olaf-kyrre", "https://heimskringla.no/api.php?action=query&revids=62403&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 8841, "66c71e5eedda4791477928460c3d2bdf44dd5b9b26184b82a2e7c4829bdf6b37", "62403"],
  ["magnus-barefoot", "https://heimskringla.no/api.php?action=query&revids=23011&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 38974, "4602a60e9f40a12aa5800af2ed99198cfcbe55da8299ee15d3484f73dbed000a", "23011"],
  ["sigurd-the-crusader", "https://heimskringla.no/api.php?action=query&revids=67202&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 55691, "2d290884b2beb692c058f1b156ea44653f055c2bd6259727d9d8f3b9f502b658", "67202"],
  ["magnus-the-blind", "https://heimskringla.no/api.php?action=query&revids=55192&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 41352, "46ebdfc1a40c4ccf0d72c9854a49b95a9c56ea621f940bd7752de3ee20fc4f92", "55192"],
  ["sons-of-harald", "https://heimskringla.no/api.php?action=query&revids=79798&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 67392, "d11d246075a5d405bb3599afad270153c9de68647f980dd911c07111adf29fc6", "79798"],
  ["hakon-herdebreid", "https://heimskringla.no/api.php?action=query&revids=63741&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 46255, "b088d50df6cc72ee942b92ed7b41f820b8074e08778483dab73e762bc9257a1c", "63741"],
  ["magnus-erlingson", "https://heimskringla.no/api.php?action=query&revids=79962&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 73393, "239a5b5bcfaea2abcaadcc7baf65b638aacfa4cd49c62ccec400f3c213c1d4bc", "79962"],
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
