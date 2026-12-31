// Pinned heimskringla.no MediaWiki API revisions for Snorre Sturlasøn, Kongesagaer (Gustav Storm, 2nd ed. 1900, Norwegian Bokmål/Riksmål).
//
// [asset id, url, bytes, sha256, immutable revision]
const PINNED_FILES = [
  ["preface", "https://heimskringla.no/api.php?action=query&revids=62242&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 8319, "249f5ae3e0b78b01d610d4575fc7273801eb42978af9befe070b4a6550f5a6ee", "62242"],
  ["ynglinga", "https://heimskringla.no/api.php?action=query&revids=63185&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 83569, "13cf7e2a2e9836900dc56a93e4a91970e63eb890263befa66bfc2f97460e114a", "63185"],
  ["halfdan-the-black", "https://heimskringla.no/api.php?action=query&revids=62605&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 14081, "4026d6a3462aa5afc34553e232ecf04405ce825d1a029e2347348cc3ed8e784c", "62605"],
  ["harald-harfager", "https://heimskringla.no/api.php?action=query&revids=58518&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 70905, "ff68073afc1520ea4874503b15f7fbb570bb1555815036dd155f0c653bfa0768", "58518"],
  ["hakon-the-good", "https://heimskringla.no/api.php?action=query&revids=63045&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 55621, "1d72c4bbf51b80ee65e7926c8383fdf10c1dc2beea267e0c08ef265d8a79a3d6", "63045"],
  ["harald-grafeld-1", "https://heimskringla.no/api.php?action=query&revids=11654&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 11805, "943a38ff8846b5a64adfc444fc9b86bbd6de8ced28939fc382608375de8a4356", "11654"],
  ["harald-grafeld-2", "https://heimskringla.no/api.php?action=query&revids=12473&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 18959, "43f62410a655bc36ee01fd8e4a1a695bd3c244d6841851fa16afb387f17cb5d8", "12473"],
  ["olaf-trygvason", "https://heimskringla.no/api.php?action=query&revids=81636&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 192059, "e0e607baddfd856d87a75abdd7882dee8019b89f5c797f0ae07e3654ed80cb31", "81636"],
  ["olaf-haraldson", "https://heimskringla.no/api.php?action=query&revids=82812&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 604092, "d4badd45571b823a0eade2e427342e3cd87011d87579639194e77a1d0d294ea9", "82812"],
  ["magnus-the-good", "https://heimskringla.no/api.php?action=query&revids=79841&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 62797, "57dca45128de8cd2b7e7362cc09cc74673904a24ce29521709620739d44675cf", "79841"],
  ["harald-hardrade", "https://heimskringla.no/api.php?action=query&revids=80230&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 168703, "4e32092b11c3a6071559f0582bccdf88c45a6568d3f980f499d9afe1d759ef84", "80230"],
  ["olaf-kyrre", "https://heimskringla.no/api.php?action=query&revids=62405&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 9976, "d424ea2206fd12b4dc50ae4cda7be30e810ab42ffb8de657442f0e7fed9cadf1", "62405"],
  ["magnus-barefoot", "https://heimskringla.no/api.php?action=query&revids=70394&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 39826, "77c76bc278b7f6be788860ee9479ea78466f4aecf6a694e792669c9467354ea1", "70394"],
  ["sigurd-the-crusader", "https://heimskringla.no/api.php?action=query&revids=67190&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 58420, "51f73245a3b5173e0d566b8c4693c9555e3fb7a2ad995af6d65d624c35f33b14", "67190"],
  ["magnus-the-blind", "https://heimskringla.no/api.php?action=query&revids=55193&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 41115, "8bfe5133981167008c21352c388dbab7538b31beb61b277696e8d63be4dee849", "55193"],
  ["sons-of-harald", "https://heimskringla.no/api.php?action=query&revids=79621&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 70252, "c25f30c6a0baa2748db855eac7c31a27159e6c58350e58279dc11f0336f5bab4", "79621"],
  ["hakon-herdebreid", "https://heimskringla.no/api.php?action=query&revids=63701&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 46047, "0479739b8880f911b30f991bd14b679d56aff036e18cfd1740c09212f099a7cc", "63701"],
  ["magnus-erlingson", "https://heimskringla.no/api.php?action=query&revids=79933&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2", 71916, "2f3bce550499d8e87227b24381395a0f0ff8f23542648169c22f041949c2400f", "79933"],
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
