// Pinned heimskringla.no MediaWiki API revisions for Snorre Sturlason, Kongesogur (Steinar Schjøtt, 2nd ed. 1900, Norwegian Nynorsk).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["preface", "https://heimskringla.no/api.php?action=query&revids=62241&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 7894, "7774cc11a6a4ebeb3bbdc331612e2330ca136e288c36618a67eaa32a02a1c212", "62241"],
  ["ynglinga", "https://heimskringla.no/api.php?action=query&revids=63184&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 82232, "9ab97a92b76a91b1e654a3571e4931b15f43c6264fb81a43ae52b27a6f05301c", "63184"],
  ["halfdan-the-black", "https://heimskringla.no/api.php?action=query&revids=62604&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 14209, "b196110aac04d31fe14f06dd384c07420f93690d656f027a1b99a5da75745540", "62604"],
  ["harald-harfager", "https://heimskringla.no/api.php?action=query&revids=58517&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 70923, "8203ae78f14e6173f146436cd45f29086b61b63cce2f7568e4c96ee12c4f95b6", "58517"],
  ["hakon-the-good", "https://heimskringla.no/api.php?action=query&revids=63044&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 57742, "a51e31df08fa2d716dfa6d2402923fa611aafc5f0ef9e85a4b5d537e99ae50d0", "63044"],
  ["harald-grafeld-1", "https://heimskringla.no/api.php?action=query&revids=10801&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 11669, "a9deb4a108e2b6285867eef8c7fab82878a7039ebc561da61dcbf6fe56f77843", "10801"],
  ["harald-grafeld-2", "https://heimskringla.no/api.php?action=query&revids=21863&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 19359, "a7461b64fe7529c393b7729fac4b2a5b388d840b8b20ab73fdd4967250928abe", "21863"],
  ["olaf-trygvason", "https://heimskringla.no/api.php?action=query&revids=81635&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 193239, "0f9d211438fa145509117c41e62e6640054bb4292d778c3a8be04f6c06b4760a", "81635"],
  ["olaf-haraldson", "https://heimskringla.no/api.php?action=query&revids=82813&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 588132, "921b7f576b02eda273e3488d7055bb18952e09121d6f2bfe9c94fd08a94d3e6e", "82813"],
  ["magnus-the-good", "https://heimskringla.no/api.php?action=query&revids=79842&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 49352, "c39b0594892c4dee88c1b95021e99c0e7ccda00e9758da65b04430ac4e64030e", "79842"],
  ["harald-hardrade", "https://heimskringla.no/api.php?action=query&revids=80229&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 152142, "0193882e591571ca8e38b955a7f60755eac53492cde4e5c07e5bcfbd840b81d5", "80229"],
  ["olaf-kyrre", "https://heimskringla.no/api.php?action=query&revids=62404&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 8789, "e70fb8e776ff2b17df459118d3f758ead1f406afccaa946e559acb5f33eda421", "62404"],
  ["magnus-barefoot", "https://heimskringla.no/api.php?action=query&revids=21251&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 36012, "1aed811e05ff51f441f2c60f603d4985d6d4c980657d115a346d6532bdab1bec", "21251"],
  ["sigurd-the-crusader", "https://heimskringla.no/api.php?action=query&revids=67191&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 53637, "ca422ef7cea6fc5875d1f84844d704165cf59dcc598e6792e77db8b6d1fe9614", "67191"],
  ["magnus-the-blind", "https://heimskringla.no/api.php?action=query&revids=55194&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 39652, "2372b171ecffd4b59b99fcd79a13c8ba2c6779beb682a0082e7abb4c9bae4a90", "55194"],
  ["sons-of-harald", "https://heimskringla.no/api.php?action=query&revids=79622&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 65732, "608db1fce4330c75404158c9fc9a4d3a755f3425ed3e1a51ea5f25b0c5f95026", "79622"],
  ["hakon-herdebreid", "https://heimskringla.no/api.php?action=query&revids=63702&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 44609, "2452492d08cc188d76eefca2a27dfb21d5836286191bb4a98e615987a32793a3", "63702"],
  ["magnus-erlingson", "https://heimskringla.no/api.php?action=query&revids=79932&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 71259, "26adaed1c7c89501c429aa04dc3a63c3ffa69e7855bf097c25d3d333db4561b7", "79932"],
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
