// The pinned Standard Ebooks source of The Three Musketeers (William Robson's translation).
//
// Every file is fetched from the production repository at one immutable Git commit, so the
// bytes are content-addressed by the publisher and can never drift under a pin. Only the text,
// its endnotes, and the package metadata are taken: the cover painting and typography carry
// their own rights and are not part of this resource.

export const THREE_MUSKETEERS_SOURCE_COMMIT = '136f0d378e2518fba34e009d4c6180f542ab052f'
export const THREE_MUSKETEERS_SOURCE_REPOSITORY = 'https://github.com/standardebooks/alexandre-dumas_the-three-musketeers_william-robson'
const RAW_ROOT = `https://raw.githubusercontent.com/standardebooks/alexandre-dumas_the-three-musketeers_william-robson/${THREE_MUSKETEERS_SOURCE_COMMIT}/`

// [asset id, path in the repository, bytes, sha256]
const PINNED_FILES = [
  ['package', 'src/epub/content.opf', 21708, '0a3ab695e80a2b346c801a0da46d2daca15e95478cea8ea41566f5b8e2b9a863'],
  ['preface', 'src/epub/text/preface.xhtml', 5687, '363e64b5c56dc7404956676d3655c7050d41c946e3277861ee42ec27f406ac31'],
  ['chapter-1', 'src/epub/text/chapter-1.xhtml', 35501, 'ac761916864c8075e2b5a49c5043a7c75a68243ce5d5787dda5719208a04aa8e'],
  ['chapter-2', 'src/epub/text/chapter-2.xhtml', 24793, 'bd7f4f47420b1d3169e9048abc0aa31755e5102a9d1053e483ed46a38d05fad6'],
  ['chapter-3', 'src/epub/text/chapter-3.xhtml', 26543, '89233cc9d1dc456e8a2a6dd0a85325a834d9e48051eedfefbdf4259dda35057f'],
  ['chapter-4', 'src/epub/text/chapter-4.xhtml', 18358, '9c80554dd7de50ab6b7ccc150e688c09ce0abb667cc6a6880f3499ce874601ce'],
  ['chapter-5', 'src/epub/text/chapter-5.xhtml', 23388, 'a5904f9a404a303ee017317ab9c89512313476ac7e472710dc072b9172bee0c5'],
  ['chapter-6', 'src/epub/text/chapter-6.xhtml', 43989, '0c0994305e3985f56aa18243c5219e2568a1b71c0b6611b19995cf360a4f0428'],
  ['chapter-7', 'src/epub/text/chapter-7.xhtml', 20610, 'e80d0d3d0720e25bcdebd4c4d24095ad0e5cb72cb8177f5241db37d3c42fc012'],
  ['chapter-8', 'src/epub/text/chapter-8.xhtml', 18259, 'c06ef075b52995408e3ec7454c3ece9e7b83faa5c0f4c6b864b3f7f6cbe0f9db'],
  ['chapter-9', 'src/epub/text/chapter-9.xhtml', 17577, '153b2c08831a70b7a910675ea2bbeb2a181e61e78713d48976f1ca932a53c627'],
  ['chapter-10', 'src/epub/text/chapter-10.xhtml', 21623, '3a6b55308eed82fa61da3def784cf16e464719a42230141e094aef996522bb63'],
  ['chapter-11', 'src/epub/text/chapter-11.xhtml', 37758, 'c12e7927ab84834446a54cbbb817305ea3ccb3fac5de03f61a39f63a0adbf783'],
  ['chapter-12', 'src/epub/text/chapter-12.xhtml', 18348, '23e4d4de3b68c927fdefe4cb2c8f060212d150ae86dbbfeeab52964a9ac54aa2'],
  ['chapter-13', 'src/epub/text/chapter-13.xhtml', 19352, 'e45bf2aeb075a06685433b56d1ecfc051fc871564ef414b697154973aa3ad00c'],
  ['chapter-14', 'src/epub/text/chapter-14.xhtml', 21855, '3e028c2b13fc4864725fb87cb634fd582c90251e037c90a4939c693e372d4fe7'],
  ['chapter-15', 'src/epub/text/chapter-15.xhtml', 18451, 'da8d63811bdacd504b827bf7b8ff4dfe76687efc9f667abe244789a09b07f559'],
  ['chapter-16', 'src/epub/text/chapter-16.xhtml', 25944, 'b69cec6013675decadd19500113d11b8f1329983dbc0086cf3aa58d23662e70c'],
  ['chapter-17', 'src/epub/text/chapter-17.xhtml', 28220, '2123a316b33ce8f3e9716f664d384e335056b6f6de471c2766b8fde4491978e7'],
  ['chapter-18', 'src/epub/text/chapter-18.xhtml', 14928, 'b92b8765e79eaff6d4e1a395931741b247ce4b8d84e41d1a155028f3f51197d3'],
  ['chapter-19', 'src/epub/text/chapter-19.xhtml', 18935, '90d55461a16f6cd7ac1a0febc6f7dea7234079e2afa42c4c3db4ed338fd52180'],
  ['chapter-20', 'src/epub/text/chapter-20.xhtml', 25276, '346040929723d046104cbe1cf40884eeac46106a0903c30ff1b7c077fb7ccd9b'],
  ['chapter-21', 'src/epub/text/chapter-21.xhtml', 21646, 'e3c2e9a0d14f4004f54bcd68b63c2bebf5e32df8fc3456dc5911abd238b0d21d'],
  ['chapter-22', 'src/epub/text/chapter-22.xhtml', 15832, '4ab01075bbc6635bac72373e04037d0ea19116d11d66a92a7f911fee0c40e139'],
  ['chapter-23', 'src/epub/text/chapter-23.xhtml', 23706, '536b5c835cc07986e3d65ff9702384766fc1e81714ba03f86b992bd3beb0f776'],
  ['chapter-24', 'src/epub/text/chapter-24.xhtml', 22189, '59209eb8a8b6b1bffe97d567692b731cb07dd8b6111d7c29702bf7edb8fe5533'],
  ['chapter-25', 'src/epub/text/chapter-25.xhtml', 41612, '5250027b333547ee4b1cf17991942bbbbe6042eb6491399c526e7b5f94aca942'],
  ['chapter-26', 'src/epub/text/chapter-26.xhtml', 36996, '231d9c50a9e72afc9426f12330b09123c17ad5db7837cb0f80de88a540dfe11b'],
  ['chapter-27', 'src/epub/text/chapter-27.xhtml', 42215, '67c01f2ac823a403192a8914962e72a0a7b9b5b1c49a16d9588b1ff8f84cebd2'],
  ['chapter-28', 'src/epub/text/chapter-28.xhtml', 30648, '2179a553333e6a4db2c558b3e53f1f182233ba4664573be5fb68b836dcf9909f'],
  ['chapter-29', 'src/epub/text/chapter-29.xhtml', 18898, '8bd9730ce77197a564be5c95ae214441126b1d7b2f0153a9034aa5c3ddc4b10c'],
  ['chapter-30', 'src/epub/text/chapter-30.xhtml', 16981, '98921a28fa752927fa9e6e2cbab7206f3760197a7a237022881203f7a716469b'],
  ['chapter-31', 'src/epub/text/chapter-31.xhtml', 16905, 'e62513afc0b2395f17ce8f50b26fb643ea0e576dc8babe7236e2a05c7aa1ace6'],
  ['chapter-32', 'src/epub/text/chapter-32.xhtml', 21129, '09ed88e267894f72562cbe5c2b16627d6d4fc5cbcac795e82a74a4ed5d799ceb'],
  ['chapter-33', 'src/epub/text/chapter-33.xhtml', 20842, '041cf9330feab46cd17580587037443c099ded3fa783378b8f5fccf7a07263c5'],
  ['chapter-34', 'src/epub/text/chapter-34.xhtml', 18807, 'e572f6a65157e6e1f22a322b28472f3169a2a1daec0d6bd16703e8d73ac1cc0a'],
  ['chapter-35', 'src/epub/text/chapter-35.xhtml', 15888, 'ecd86e1e2f5932f8573044cf818f0ce202cabb5cf4c4281d21dc143fd9164a84'],
  ['chapter-36', 'src/epub/text/chapter-36.xhtml', 16032, '5c81731b685f7e1f0242221b15598a5903658e93ca07117d4f5340f92083c1bd'],
  ['chapter-37', 'src/epub/text/chapter-37.xhtml', 15225, '03316212c52d3349e6e15df5b6a24339407444a3bdf30df33fa994126f41625c'],
  ['chapter-38', 'src/epub/text/chapter-38.xhtml', 20142, '362db9c8449bb87321b3e95e05da8ca9d054cf6ad156ff7150ba907dbb5ff46a'],
  ['chapter-39', 'src/epub/text/chapter-39.xhtml', 20080, '5e5420c625d7e7b1e62791d43c039e63a31512784a8a16097d9ee3b10157b7d4'],
  ['chapter-40', 'src/epub/text/chapter-40.xhtml', 17684, 'a9162247edda233f18945bd0d43bec12dd11c089c7f94087e240d3baa4eabc8d'],
  ['chapter-41', 'src/epub/text/chapter-41.xhtml', 27856, '7b05e129f90c2d34ee5127113376c1541ce18539c4b9ae50eee9f2bc8b35a2c8'],
  ['chapter-42', 'src/epub/text/chapter-42.xhtml', 16946, 'e2d59646b2093c441d5cf9eec416d7694a30492749dd866b9d9a41cadff1e13b'],
  ['chapter-43', 'src/epub/text/chapter-43.xhtml', 18083, 'a253f65c6468e2d671911bf9a07e5416b9253ed6ca942b2fcf160e581059b44e'],
  ['chapter-44', 'src/epub/text/chapter-44.xhtml', 18004, '7977cce95ab02d30e45ea34162e3f524831be7d792b3c03893215ae0179692b5'],
  ['chapter-45', 'src/epub/text/chapter-45.xhtml', 13416, 'c8e3bde2399cae1b01a2bdcd2d6d0f753a8179e6df8c763682669511368cb837'],
  ['chapter-46', 'src/epub/text/chapter-46.xhtml', 15032, 'a7c8abf5dfbe54e94f77419973cd4d30f429693d58a197c0a158e805d17d5db3'],
  ['chapter-47', 'src/epub/text/chapter-47.xhtml', 36184, '5c8422cce538b67411af931399b319ddc5bc898fecfc5f521e336e40c643c1e1'],
  ['chapter-48', 'src/epub/text/chapter-48.xhtml', 31923, '700f3a2a866f481d045de244f7081e3399efa0376992fb7b5e404bd688c06183'],
  ['chapter-49', 'src/epub/text/chapter-49.xhtml', 17595, '635d7663659f37a672afb5b2225ea47c193a6a47330c412fdca7ffe9a17d2fda'],
  ['chapter-50', 'src/epub/text/chapter-50.xhtml', 16931, '1dff464af48ed1fd83f182e3c6b8ea4b111f8fbd7093a855c4f09992c681e771'],
  ['chapter-51', 'src/epub/text/chapter-51.xhtml', 24627, '2ec17f1f7ef7944fdb66167dc41442b91c9f2a27df7ff8c7349abfb43d429984'],
  ['chapter-52', 'src/epub/text/chapter-52.xhtml', 15804, '7ba774b39a753a7974ace2acfed23d62478d617adbc712c17c049925ffee30f5'],
  ['chapter-53', 'src/epub/text/chapter-53.xhtml', 16431, 'e0569ce5d56c597d84bd105db501dfc556dfc737a5570ffb15b4da7f580e99cd'],
  ['chapter-54', 'src/epub/text/chapter-54.xhtml', 19530, '7aa976c4bd2c15d558c06781e2bea677cba34b5c932813028c2a1ff09541b919'],
  ['chapter-55', 'src/epub/text/chapter-55.xhtml', 18755, 'd3f2d2df83dcf18e999ed25c1ec2c4d8ad19a01d8f9543b8cd2de7aa665e3c22'],
  ['chapter-56', 'src/epub/text/chapter-56.xhtml', 32543, 'd16aca453ec8faab54147cee5a7f7f134ec82d1e72777322525f4a3ed29a58d5'],
  ['chapter-57', 'src/epub/text/chapter-57.xhtml', 14536, '92e65898deebaa1030f70767dbf3aa66e9ddc3d76b7fccd545c009bbf7585df1'],
  ['chapter-58', 'src/epub/text/chapter-58.xhtml', 17573, '2ed16a9894e559c12bda5984f45dc4088aa45979aa017b70aa53f6bab83c77b1'],
  ['chapter-59', 'src/epub/text/chapter-59.xhtml', 22702, '4a919e7dcd54e027c22c2f7fcb761455ffa44401649011d375fda11de3495939'],
  ['chapter-60', 'src/epub/text/chapter-60.xhtml', 12978, '3e96043938153999d0ff4a0716bf21edf6edf86e6c4ef0420e50d50070b8ce1e'],
  ['chapter-61', 'src/epub/text/chapter-61.xhtml', 28538, 'b2285350e0dd04cdfad7b9d278c5ff72567ed6fac4af99ef5553af4c9b7fd376'],
  ['chapter-62', 'src/epub/text/chapter-62.xhtml', 10794, '5754a508ef632b92b0193f86bca1a33f53db21cf94c2744a324fd2d15d69b465'],
  ['chapter-63', 'src/epub/text/chapter-63.xhtml', 29544, 'cdd6f0fdb3a676500616d0e21e941ca7bbf03ac755306d55becf6edf746196c1'],
  ['chapter-64', 'src/epub/text/chapter-64.xhtml', 12540, '4bd42303b5f42ea63ef5b376e865f87116af7adfb78f9e7cde33a455089c8451'],
  ['chapter-65', 'src/epub/text/chapter-65.xhtml', 16711, 'b7975033b6f31254ca97b142b4628e770f1cfa4426c2e0677196d5956f46b5a3'],
  ['chapter-66', 'src/epub/text/chapter-66.xhtml', 10006, 'de562753274b0f9c1deaf1066150e62c485d1841733d01a845f4352865a6b8bb'],
  ['chapter-67', 'src/epub/text/chapter-67.xhtml', 19837, 'e7e149b6567a9b1e8a16fb2807a5ff36b33162f490ad9140d7ab96d8c540e2a8'],
  ['epilogue', 'src/epub/text/epilogue.xhtml', 3382, 'fa5b19d3a3a3458cf786d91588dc7cd3fd6089e7303ba891f4248a856e99b4c2'],
  ['endnotes', 'src/epub/text/endnotes.xhtml', 1981, 'ea19cdf3c9752fe5baafd480d86ddbf24953c1bdac33b0778c061c1e4c105585'],
]

export const THREE_MUSKETEERS_ASSETS = PINNED_FILES.map(([id, path, bytes, sha256]) => ({
  id,
  name: path.split('/').pop(),
  kind: 'download',
  url: `${RAW_ROOT}${path}`,
  bytes,
  sha256,
  immutableRevision: THREE_MUSKETEERS_SOURCE_COMMIT,
}))

// The reading text in spine order: the preface, the 67 chapters, and the epilogue.
export const THREE_MUSKETEERS_TEXT_ASSET_IDS = THREE_MUSKETEERS_ASSETS
  .map((asset) => asset.id)
  .filter((id) => id === 'preface' || id === 'epilogue' || id.startsWith('chapter-'))
export const THREE_MUSKETEERS_ENDNOTES_ASSET_ID = 'endnotes'
export const THREE_MUSKETEERS_DOWNLOAD_BYTES = THREE_MUSKETEERS_ASSETS.reduce((total, asset) => total + asset.bytes, 0)
