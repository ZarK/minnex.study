import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import Ajv2020 from 'ajv/dist/2020.js'

import {
  AZGAAR_FIELD_MAPPINGS,
  SEMANTIC_LAYER_SLOTS,
  STUDY_CONTRACT_URI_PREFIX,
  TRUST_TIER_MATRIX,
  getStudyContract,
  listContractResources,
  listStudyContracts,
} from '../server/contracts/study-contracts.mjs'
import {
  SEMANTIC_LAYER_SLOT_IDS,
  detectStudyArtifactFormat,
  isSafePackRelativePath,
  validateStudyArtifact,
} from '../server/contracts/validate-study-artifact.mjs'
import {
  INTAKE_COMMENT_SENTINEL,
  classifyOpenHost,
  evaluateCorpusIntake,
  evaluateLifePlus70,
  findCatalogDuplicates,
  parseSuggestCorpusIssueBody,
} from '../server/contracts/corpus-license-intake.mjs'
import { runIntakeCli } from '../scripts/catalog/intake-check.mjs'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const EXAMPLES_DIR = join(REPO_ROOT, 'server', 'contracts', 'examples')

function loadExample(filename) {
  return JSON.parse(readFileSync(join(EXAMPLES_DIR, filename), 'utf8'))
}

function buildAjv() {
  const ajv = new Ajv2020({ allErrors: true, strict: false })
  ajv.addFormat('uri', /^https?:\/\/\S+$/iu)
  ajv.addFormat('date-time', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u)
  return ajv
}

function buildIssueMarkdown(overrides = {}) {
  const values = {
    workTitle: 'Brand',
    originalLanguage: 'Norwegian',
    editionLanguage: 'Norwegian (Bokmål)',
    worldAndEra: 'Earth · Western Norway, 19th century',
    upstreamUrl: 'https://www.bokselskap.no/boker/brand/tittelside',
    authorName: 'Henrik Ibsen',
    authorRights: '1906',
    editionKind: 'Original language text (no translator or modern critical edition)',
    translatorName: '_No response_',
    translatorRights: '_No response_',
    sourceLicense: 'Bokselskap.no / Heimskringla.no / Project Runeberg / Nasjonalbiblioteket NB.no (Public Domain)',
    rightsProofUrl: 'https://www.bokselskap.no/om-bokselskap',
    notes: 'Five-act dramatic poem first published in 1866.',
    attestations: [
      '- [X] I confirmed the original author died more than 70 years ago (Norway/EU Life+70) or released the work under CC0 / CC BY / CC BY-SA.',
      '- [X] If this is a translation or critical edition, I confirmed the translator/editor ALSO died more than 70 years ago or released it under CC0 / CC BY / CC BY-SA.',
      '- [X] I confirmed the source transcription has NO Non-Commercial (NC) and NO No-Derivatives (ND) restrictions.',
      '- [X] I understand copyrighted or personal books cannot join the official catalog and can instead be imported privately as a local pack.',
    ].join('\n'),
    ...overrides,
  }
  return [
    '### Work title', '', values.workTitle, '',
    '### Original language', '', values.originalLanguage, '',
    '### Edition language', '', values.editionLanguage, '',
    '### World, region, and historical era', '', values.worldAndEra, '',
    '### Upstream HTTPS URL', '', values.upstreamUrl, '',
    '### Original author', '', values.authorName, '',
    '### Original author death year or open license', '', values.authorRights, '',
    '### Is this a translation or modern critical edition?', '', values.editionKind, '',
    '### Translator or critical editor name', '', values.translatorName, '',
    '### Translator / critical editor death year or open license', '', values.translatorRights, '',
    '### Source / transcription license', '', values.sourceLicense, '',
    '### Direct rights / colophon proof URL', '', values.rightsProofUrl, '',
    '### Additional context', '', values.notes, '',
    '### Licensing attestations', '', values.attestations, '',
  ].join('\n')
}

// ---- 1. Contract Registry & Draft 2020-12 Schema Compilation -------------------------

test('contract registry lists all formats, MCP resources, 10 semantic slots, and trust tiers', () => {
  const contracts = listStudyContracts()
  const formats = contracts.map((item) => item.format)
  assert.deepEqual(formats, [
    'minnex.catalog/1',
    'minnex.study-world/1',
    'minnex.study-corpus/1',
    'minnex.work-names/4',
    'minnex.study-lineage/1',
    'minnex.pack/1',
    'azgaar-import/1',
  ])

  assert.equal(SEMANTIC_LAYER_SLOTS.length, 10)
  assert.deepEqual(SEMANTIC_LAYER_SLOTS.map((slot) => slot.id), [...SEMANTIC_LAYER_SLOT_IDS])
  assert.ok(TRUST_TIER_MATRIX.official && TRUST_TIER_MATRIX.publisher && TRUST_TIER_MATRIX.local)
  assert.ok(AZGAAR_FIELD_MAPPINGS.length >= 8)

  const byTopic = getStudyContract('study-world')
  const byFormat = getStudyContract('minnex.study-world/1')
  const byUri = getStudyContract(`${STUDY_CONTRACT_URI_PREFIX}study-world`)
  assert.equal(byTopic.format, 'minnex.study-world/1')
  assert.equal(byFormat.topic, 'study-world')
  assert.equal(byUri.topic, 'study-world')
  assert.equal(byTopic.examples.length, 2)
  assert.ok(byTopic.authoringRecipe.length >= 4)

  assert.equal(getStudyContract('licensing')?.topic, 'licensing')
  assert.equal(getStudyContract('semantic-layers')?.slotIds.length, 10)
  assert.equal(getStudyContract('does-not-exist'), null)

  const resources = listContractResources()
  assert.equal(resources.length, contracts.length + 2)
  assert.ok(resources.every((res) => res.uri.startsWith(STUDY_CONTRACT_URI_PREFIX) && res.mimeType === 'application/json'))
})

test('every Draft 2020-12 JSON Schema compiles under Ajv and validates all bundled examples', () => {
  const ajv = buildAjv()
  for (const summary of listStudyContracts()) {
    const bundle = getStudyContract(summary.topic)
    const validate = ajv.compile(bundle.schema)
    assert.ok(bundle.examples.length > 0, `expected at least one example for ${summary.topic}`)
    for (const example of bundle.examples) {
      const ajvOk = validate(example.data)
      assert.equal(ajvOk, true, `Ajv failed for ${example.filename}: ${JSON.stringify(validate.errors)}`)
      assert.equal(detectStudyArtifactFormat(example.data), bundle.format)

      const oracleAuto = validateStudyArtifact({ data: example.data })
      assert.equal(oracleAuto.valid, true, `validateStudyArtifact(auto) failed for ${example.filename}: ${JSON.stringify(oracleAuto.errors)}`)
      assert.equal(oracleAuto.format, bundle.format)

      const oracleExplicit = validateStudyArtifact({ format: bundle.format, data: example.data })
      assert.equal(oracleExplicit.valid, true, `validateStudyArtifact(explicit) failed for ${example.filename}: ${JSON.stringify(oracleExplicit.errors)}`)
    }
  }
})

// ---- 2. minnex.catalog/1 & Trust Tier Licensing Matrix -------------------------------

test('minnex.catalog/1 enforces official vs publisher vs local licensing tiers and safe paths', () => {
  const publisherFeed = loadExample('catalog-publisher.example.json')
  assert.equal(validateStudyArtifact({ data: publisherFeed }).valid, true)

  // Official tier rejects NC/ND and LicenseRef-User-Personal.
  const ncFeed = structuredClone(publisherFeed)
  ncFeed.trustTier = 'official'
  ncFeed.packs[0].trustTier = 'official'
  ncFeed.packs[0].license = {
    spdx: 'CC-BY-NC-SA-4.0',
    url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
    commercial: 'restricted',
    limits: ['Non-commercial use only.'],
    attribution: 'Example',
    acceptance: 'none',
  }
  const ncResult = validateStudyArtifact({ data: ncFeed })
  assert.equal(ncResult.valid, false)
  assert.ok(ncResult.errors.some((e) => e.code === 'license_nc_nd_forbidden'))

  const personalOfficial = structuredClone(publisherFeed)
  personalOfficial.trustTier = 'official'
  personalOfficial.packs = [personalOfficial.packs[1]]
  personalOfficial.packs[0].trustTier = 'official'
  personalOfficial.packs[0].license.spdx = 'LicenseRef-User-Personal'
  const personalOfficialResult = validateStudyArtifact({ data: personalOfficial })
  assert.equal(personalOfficialResult.valid, false)
  assert.ok(personalOfficialResult.errors.some((e) => e.code === 'license_personal_not_allowed'))

  // Local tier explicitly permits LicenseRef-User-Personal without HTTPS asset URLs.
  const localFeed = structuredClone(publisherFeed)
  localFeed.trustTier = 'local'
  localFeed.packs = [localFeed.packs[0]]
  localFeed.packs[0].trustTier = 'local'
  localFeed.packs[0].license = {
    spdx: 'LicenseRef-User-Personal',
    commercial: 'restricted',
    limits: ['Personal device copy only.'],
    attribution: null,
    acceptance: 'none',
  }
  localFeed.packs[0].assets = localFeed.packs[0].assets.map(({ url: _url, ...rest }) => rest)
  const localResult = validateStudyArtifact({ data: localFeed })
  assert.equal(localResult.valid, true, JSON.stringify(localResult.errors))

  // Unsafe Windows / traversal paths and reserved pack ID rejected.
  assert.equal(isSafePackRelativePath('editions/en/chapters.json'), true)
  assert.equal(isSafePackRelativePath('../secret.txt'), false)
  assert.equal(isSafePackRelativePath('data/CON.txt'), false)
  assert.equal(isSafePackRelativePath('data/aux .txt'), false)
  assert.equal(isSafePackRelativePath('data/COM¹.json'), false)
  assert.equal(isSafePackRelativePath('/abs/path.json'), false)

  const badPathFeed = structuredClone(publisherFeed)
  badPathFeed.packs[0].id = 'location'
  badPathFeed.packs[0].assets[0].path = 'data/NUL.json'
  const badPathResult = validateStudyArtifact({ data: badPathFeed })
  assert.equal(badPathResult.valid, false)
  assert.ok(badPathResult.errors.some((e) => e.code === 'reserved_pack_id'))
  assert.ok(badPathResult.errors.some((e) => e.code === 'unsafe_file_path'))
})

// ---- 3. minnex.study-world/1 Multi-Surface, Cycles & Calendar Invariants -------------

test('minnex.study-world/1 validates planar fantasy and multi-surface sci-fi galaxy/planet/structure worlds', () => {
  const fantasy = loadExample('study-world-fantasy-planar.example.json')
  const scifi = loadExample('study-world-scifi-multisurface.example.json')

  const r1 = validateStudyArtifact({ data: fantasy })
  assert.equal(r1.valid, true, JSON.stringify(r1.errors))
  assert.equal(fantasy.surfaces[0].spatial.crs, 'planar-bounds')
  assert.equal(fantasy.surfaces[1].kind, 'structure')
  assert.equal(fantasy.surfaces[1].levels.length, 3)

  const r2 = validateStudyArtifact({ data: scifi })
  assert.equal(r2.valid, true, JSON.stringify(r2.errors))
  assert.deepEqual(scifi.surfaces.map((s) => s.kind), ['celestial-overview', 'globe', 'structure'])
  assert.equal(scifi.surfaces[1].spatial.crs, 'spherical-lonlat')
  assert.equal(scifi.surfaces[2].levels.length, 3)
})

test('minnex.study-world/1 rejects unknown defaultSurfaceId, parentSurfaceId cycles, calendar overlaps/gaps, and invalid portals', () => {
  const scifi = loadExample('study-world-scifi-multisurface.example.json')

  // Unknown defaultSurfaceId
  const badDefault = structuredClone(scifi)
  badDefault.defaultSurfaceId = 'missing-surface'
  const rDefault = validateStudyArtifact({ data: badDefault })
  assert.equal(rDefault.valid, false)
  assert.ok(rDefault.errors.some((e) => e.code === 'unknown_default_surface'))

  // 3-surface parentSurfaceId cycle: sector-chart -> kestrel-orbital -> kestrel-iv -> sector-chart
  const cyclic = structuredClone(scifi)
  cyclic.surfaces[0].parentSurfaceId = 'kestrel-orbital'
  const rCycle = validateStudyArtifact({ data: cyclic })
  assert.equal(rCycle.valid, false)
  assert.ok(rCycle.errors.some((e) => e.code === 'surface_parent_cycle'))

  // Overlapping eras
  const overlap = structuredClone(scifi)
  overlap.calendar.eras[1].startTick = 0 // overlaps era[0].endTick === 0
  const rOverlap = validateStudyArtifact({ data: overlap })
  assert.equal(rOverlap.valid, false)
  assert.ok(rOverlap.errors.some((e) => e.code === 'calendar_era_overlap'))

  // Non-contiguous gap between eras
  const gap = structuredClone(scifi)
  gap.calendar.eras[2].startTick = 405 // gap 401..404 after era[1].endTick === 400
  const rGap = validateStudyArtifact({ data: gap })
  assert.equal(rGap.valid, false)
  assert.ok(rGap.errors.some((e) => e.code === 'calendar_era_gap'))

  // Portal targeting nonexistent level
  const badPortal = structuredClone(scifi)
  badPortal.surfaces[1].portals[0].targetLevelId = 'deck-99'
  const rPortal = validateStudyArtifact({ data: badPortal })
  assert.equal(rPortal.valid, false)
  assert.ok(rPortal.errors.some((e) => e.code === 'unknown_portal_level'))

  // Unknown semantic layer slot rejected
  const badSlot = structuredClone(scifi)
  badSlot.surfaces[0].semanticLayers['invented-slot'] = { label: 'Invalid' }
  const rSlot = validateStudyArtifact({ data: badSlot })
  assert.equal(rSlot.valid, false)
})

// ---- 4. minnex.study-corpus/1 --------------------------------------------------------

test('minnex.study-corpus/1 validates self-describing corpus.json and rejects bad spans or paths', () => {
  const corpus = loadExample('study-corpus.example.json')
  assert.equal(validateStudyArtifact({ data: corpus }).valid, true)

  // Rejected under official tier because license is LicenseRef-User-Personal.
  const asOfficial = validateStudyArtifact({ data: corpus, trustTier: 'official' })
  assert.equal(asOfficial.valid, false)
  assert.ok(asOfficial.errors.some((e) => e.code === 'license_personal_not_allowed'))

  // Inverted setting ticks and unsafe namesAsset path rejected.
  const broken = structuredClone(corpus)
  broken.setting.startTick = 500
  broken.setting.endTick = 100
  broken.namesAsset.path = '../escape/names.json'
  const rBroken = validateStudyArtifact({ data: broken })
  assert.equal(rBroken.valid, false)
  assert.ok(rBroken.errors.some((e) => e.code === 'setting_span_invalid'))
  assert.ok(rBroken.errors.some((e) => e.code === 'unsafe_file_path'))
})

// ---- 5. minnex.work-names/4 & Zero-Excerpt Copyright Enforcement ---------------------

test('minnex.work-names/4 validates v4 canonical identities, multi-surface points, and real v3 packs with zero false positives', () => {
  const v4 = loadExample('work-names-v4.example.json')
  const rV4 = validateStudyArtifact({ data: v4 })
  assert.equal(rV4.valid, true, JSON.stringify(rV4.errors))

  const realDir = join(REPO_ROOT, 'reviewed-sources', 'work-names')
  const v3Files = readdirSync(realDir).filter((file) => file.endsWith('.names.json')).sort()
  let checkedV3Count = 0
  for (const file of v3Files) {
    const pack = JSON.parse(readFileSync(join(realDir, file), 'utf8'))
    if (pack.format !== 'minnex.work-names/3') continue
    const result = validateStudyArtifact({ format: 'minnex.work-names/4', data: pack })
    assert.equal(result.valid, true, `${file} failed: ${JSON.stringify(result.errors.slice(0, 3))}`)
    assert.ok(result.warnings.some((w) => w.code === 'legacy_work_names_v3'))
    checkedV3Count += 1
  }
  assert.ok(checkedV3Count >= 10, `expected to validate real v3 packs, found ${checkedV3Count}`)
})

test('minnex.work-names/4 strictly rejects prose excerpt fields and prose sentences inside entries', () => {
  const base = loadExample('work-names-v4.example.json')

  // Forbidden excerpt field anywhere in payload
  const withExcerptField = structuredClone(base)
  withExcerptField.people[0].excerpt = 'King Aldric stood upon the iron walls at dawn.'
  const rField = validateStudyArtifact({ data: withExcerptField })
  assert.equal(rField.valid, false)
  assert.ok(rField.errors.some((e) => e.code === 'work_names_excerpt_field'))

  // String sentence text on relation (only numeric 0-based sentence index is permitted!)
  const withSentenceString = structuredClone(base)
  withSentenceString.relations[0].sentence = 'Aldric entered Ravenhold before the winter tide.'
  const rRelText = validateStudyArtifact({ data: withSentenceString })
  assert.equal(rRelText.valid, false)
  assert.ok(rRelText.errors.some((e) => e.code === 'work_names_excerpt_field'))

  // Prose sentence smuggled inside matchNames[]
  const withProseMatchName = structuredClone(base)
  withProseMatchName.people[0].matchNames.push('Aldric sailed across the frozen northern bay at sunrise.')
  const rProseMatch = validateStudyArtifact({ data: withProseMatchName })
  assert.equal(rProseMatch.valid, false)
  assert.ok(rProseMatch.errors.some((e) => e.code === 'work_names_prose_excerpt'))

  // Quoted passage smuggled inside rule
  const withQuotedRule = structuredClone(base)
  withQuotedRule.people[0].rule = 'matched from "Aldric raised the iron banner above Ravenhold"'
  const rProseRule = validateStudyArtifact({ data: withQuotedRule })
  assert.equal(rProseRule.valid, false)
  assert.ok(rProseRule.errors.some((e) => e.code === 'work_names_prose_excerpt'))

  // Multi-sentence prose smuggled inside label is rejected
  const withTwoSentences = structuredClone(base)
  withTwoSentences.people[0].label = 'He rode east. She sailed west.'
  const rTwoSentences = validateStudyArtifact({ data: withTwoSentences })
  assert.equal(rTwoSentences.valid, false)
  assert.ok(rTwoSentences.errors.some((e) => e.code === 'work_names_prose_excerpt'))

  // Genuine historical names with punctuated Roman numerals (IX., VII.), saint abbreviations (SS.),
  // heraldic multi-title styles, and short-book narrativeChapters metadata are accepted
  const withHistoricalNames = structuredClone(base)
  withHistoricalNames.quality.narrativeChapters = 2
  withHistoricalNames.people[0].label = 'Abu Nasr Mohammed IX. ed-Dhahir bi-emri ’llah'
  withHistoricalNames.people[0].matchNames = [
    'Abu Nasr Mohammed IX. ed-Dhahir bi-emri ’llah',
    'Abu’l Abbas Ahmed VII. en-Nassir lidini ’llah',
    'Charles, King of Navarre, Earl of Evreux, Count of Champagne, who also writeth himself Overlord of Bearn',
  ]
  withHistoricalNames.groups = [{
    key: 'convent-ss-giovanni-paolo',
    label: 'Convent of SS. Giovanni and Paolo',
    matchNames: ['Convent of SS. Giovanni and Paolo'],
    units: ['c1/1'],
    kind: 'group',
    confidence: 'none',
    rule: 'named in the text',
  }]
  const rHistorical = validateStudyArtifact({ data: withHistoricalNames })
  assert.equal(rHistorical.valid, true, JSON.stringify(rHistorical.errors))

  // Mismatched canonical id vs legacy qid + uncredited point source
  const mismatched = structuredClone(base)
  mismatched.people[2].identity = { id: 'wikidata:Q1405', qid: 'Q9999' }
  mismatched.places[0].point.source = 'uncredited-source'
  const rMismatch = validateStudyArtifact({ data: mismatched })
  assert.equal(rMismatch.valid, false)
  assert.ok(rMismatch.errors.some((e) => e.code === 'identity_qid_mismatch'))
  assert.ok(rMismatch.errors.some((e) => e.code === 'uncredited_point_source'))
})

// ---- 6. minnex.study-lineage/1 Cycle & Reference Checks ------------------------------

test('minnex.study-lineage/1 validates acyclic lineages and rejects parent/child & house cycles', () => {
  const lineage = loadExample('study-lineage.example.json')
  const rValid = validateStudyArtifact({ data: lineage })
  assert.equal(rValid.valid, true, JSON.stringify(rValid.errors))

  // 3-node transitive parent cycle: aldric -> freya -> astrid -> aldric
  const cyclicPeople = structuredClone(lineage)
  cyclicPeople.people[0].parentIds = ['world:aethelgard:person:freya-i']
  cyclicPeople.people[2].parentIds = ['world:aethelgard:person:astrid-of-vel']
  cyclicPeople.people[1].parentIds = ['world:aethelgard:person:aldric-i']
  const rCycle = validateStudyArtifact({ data: cyclicPeople })
  assert.equal(rCycle.valid, false)
  assert.ok(rCycle.errors.some((e) => e.code === 'lineage_parent_cycle'))

  // Self-parent cycle
  const selfParent = structuredClone(lineage)
  selfParent.people[0].parentIds = [selfParent.people[0].personId]
  const rSelf = validateStudyArtifact({ data: selfParent })
  assert.equal(rSelf.valid, false)
  assert.ok(rSelf.errors.some((e) => e.code === 'lineage_parent_cycle'))

  // Cyclic houses
  const cyclicHouse = structuredClone(lineage)
  cyclicHouse.houses[0].parentHouseId = cyclicHouse.houses[1].houseId
  const rHouse = validateStudyArtifact({ data: cyclicHouse })
  assert.equal(rHouse.valid, false)
  assert.ok(rHouse.errors.some((e) => e.code === 'lineage_house_cycle'))

  // Reign outside lifespan warns cleanly
  const earlyReign = structuredClone(lineage)
  earlyReign.reigns[0].startTick = -50
  const rWarn = validateStudyArtifact({ data: earlyReign })
  assert.equal(rWarn.valid, true)
  assert.ok(rWarn.warnings.some((w) => w.code === 'reign_before_birth'))
})

// ---- 7. minnex.pack/1 & azgaar-import/1 ----------------------------------------------

test('minnex.pack/1 enforces minnex.core pack rules and local tier allowance', () => {
  const pack = loadExample('pack.example.json')
  assert.equal(validateStudyArtifact({ data: pack }).valid, true)

  // Unpinned branch URL rejected
  const branchPack = structuredClone(pack)
  branchPack.files[0].url = 'https://raw.githubusercontent.com/org/repo/main/data.json'
  const rBranch = validateStudyArtifact({ data: branchPack })
  assert.equal(rBranch.valid, false)
  assert.ok(rBranch.errors.some((e) => e.code === 'unpinned_branch_url'))

  // Local origin with LicenseRef-User-Personal passes under local tier
  const localPack = {
    format: 'minnex.pack/1',
    id: 'my-local-book',
    version: '1.0.0',
    title: 'My Local Book',
    kind: 'corpus',
    engine: 'files',
    capabilities: [],
    origin: 'local',
    source: { publisher: 'Local Reader', homepage: 'local://my-local-book', revision: '1.0.0' },
    license: {
      spdx: 'LicenseRef-User-Personal',
      commercial: 'restricted',
      limits: ['Personal local copy only.'],
      attribution: null,
      acceptance: 'none',
    },
    files: [
      {
        path: 'corpus.json',
        bytes: 512,
        sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      },
    ],
  }
  const rLocal = validateStudyArtifact({ data: localPack, trustTier: 'local' })
  assert.equal(rLocal.valid, true, JSON.stringify(rLocal.errors))
})

test('azgaar-import/1 validates full Azgaar export mapping and warns on missing heightmap cells', () => {
  const azgaar = loadExample('azgaar-import.example.json')
  assert.equal(validateStudyArtifact({ data: azgaar }).valid, true)

  const missingHeight = structuredClone(azgaar)
  const { cells: _cells, ...packWithoutCells } = missingHeight.source.pack
  missingHeight.source.pack = packWithoutCells
  const rWarn = validateStudyArtifact({ data: missingHeight })
  assert.equal(rWarn.valid, true)
  assert.ok(rWarn.warnings.some((w) => w.code === 'azgaar_missing_heightmap'))

  const invalidHeight = structuredClone(azgaar)
  invalidHeight.source.pack.cells.h = [150]
  const rInvalid = validateStudyArtifact({ data: invalidHeight })
  assert.equal(rInvalid.valid, false)
})

// ---- 8. Corpus Licensing Intake Gate & GitHub Issue Form Parser ----------------------

test('evaluateLifePlus70 enforces Norway/EU Life+70 cutoff boundary accurately', () => {
  // Reference year 2026 -> cutoff 1955 (1955 + 71 === 2026)
  const okBoundary = evaluateLifePlus70('1955', 2026)
  assert.equal(okBoundary.status, 'ok')
  assert.equal(okBoundary.deathYear, 1955)
  assert.equal(okBoundary.cutoffYear, 1955)

  const failBoundary = evaluateLifePlus70('1956', 2026)
  assert.equal(failBoundary.status, 'fail')
  assert.equal(failBoundary.code, 'life_plus_70_failed')
  assert.equal(failBoundary.entersPublicDomainYear, 2027)

  assert.equal(evaluateLifePlus70('1837–1898', 2026).status, 'ok')
  assert.equal(evaluateLifePlus70('Ancient / pre-1500', 2026).status, 'ok')
  assert.equal(evaluateLifePlus70('c. 700 BCE', 2026).status, 'ok')
  assert.equal(evaluateLifePlus70('CC0-1.0', 2026).status, 'ok')
  assert.equal(evaluateLifePlus70('CC-BY-NC-4.0', 2026).status, 'fail')
  assert.equal(evaluateLifePlus70('Still living', 2026).status, 'fail')
})

test('parseSuggestCorpusIssueBody parses GitHub Issue Form markdown cleanly', () => {
  const md = buildIssueMarkdown()
  const parsed = parseSuggestCorpusIssueBody(md)
  assert.equal(parsed.workTitle, 'Brand')
  assert.equal(parsed.authorName, 'Henrik Ibsen')
  assert.equal(parsed.authorRights, '1906')
  assert.equal(parsed.translatorName, '')
  assert.equal(parsed.translatorRights, '')
  assert.equal(parsed.attestations.checkedCount, 4)
  assert.equal(parsed.attestations.allChecked, true)
})

test('evaluateCorpusIntake grants license:auto-ok + status:ready-for-processing for verified public-domain work', async () => {
  const report = await evaluateCorpusIntake(buildIssueMarkdown(), { referenceYear: 2026 })
  assert.equal(report.decision, 'auto-ok')
  assert.deepEqual(report.labels, ['license:auto-ok', 'status:ready-for-processing'])
  assert.equal(report.duplicate.found, false)
  assert.ok(report.commentMarkdown.startsWith(INTAKE_COMMENT_SENTINEL))
  assert.match(report.commentMarkdown, /minnex-study pack/u)
  assert.equal(classifyOpenHost('https://www.bokselskap.no/boker/brand/tittelside').hostId, 'bokselskap')
})

test('evaluateCorpusIntake catches the modern translator copyright trap on an ancient work', async () => {
  const trapMd = buildIssueMarkdown({
    workTitle: 'The Argonautica (Modern Translation)',
    originalLanguage: 'Ancient Greek',
    editionLanguage: 'English',
    upstreamUrl: 'https://standardebooks.org/ebooks/apollonius-rhodius/argonautica/modern',
    authorName: 'Apollonius of Rhodes',
    authorRights: 'Ancient / pre-1500',
    editionKind: 'Translation of an older work',
    translatorName: 'Robert Fagles',
    translatorRights: 'Died 2008',
    sourceLicense: 'Standard Ebooks (CC0 1.0 Public Domain Dedication)',
    rightsProofUrl: 'https://standardebooks.org/ebooks/apollonius-rhodius/argonautica/modern/text/colophon',
  })
  const report = await evaluateCorpusIntake(trapMd, { referenceYear: 2026 })
  assert.equal(report.decision, 'needs-review')
  assert.deepEqual(report.labels, ['license:needs-review'])
  assert.equal(report.checks.author.status, 'ok')
  assert.equal(report.checks.translator.status, 'fail')
  assert.equal(report.checks.translator.code, 'translator_in_copyright')

  // Same ancient work with a Life+70-cleared translator (died 1912) passes!
  const clearMd = buildIssueMarkdown({
    workTitle: 'The Argonautica (Seaton Translation)',
    originalLanguage: 'Ancient Greek',
    editionLanguage: 'English',
    upstreamUrl: 'https://en.wikisource.org/wiki/Argonautica_(Seaton)',
    authorName: 'Apollonius of Rhodes',
    authorRights: 'Ancient / pre-1500',
    editionKind: 'Translation of an older work',
    translatorName: 'R. C. Seaton',
    translatorRights: '1915',
    sourceLicense: 'Wikisource (CC BY-SA 4.0 / Public Domain)',
    rightsProofUrl: 'https://en.wikisource.org/wiki/Wikisource:Copyright',
  })
  const clearReport = await evaluateCorpusIntake(clearMd, { referenceYear: 2026 })
  assert.equal(clearReport.decision, 'auto-ok')
  assert.deepEqual(clearReport.labels, ['license:auto-ok', 'status:ready-for-processing'])
})

test('evaluateCorpusIntake rejects NC/ND licenses, detects catalog duplicates, and supports --online HEAD checks', async () => {
  // NC/ND rejection
  const ncMd = buildIssueMarkdown({
    sourceLicense: 'Non-commercial (CC BY-NC) or No-Derivatives (CC BY-ND) — NOT ELIGIBLE',
  })
  const ncReport = await evaluateCorpusIntake(ncMd, { referenceYear: 2026 })
  assert.equal(ncReport.decision, 'needs-review')
  assert.equal(ncReport.checks.transcription.status, 'fail')
  assert.deepEqual(ncReport.labels, ['license:needs-review'])

  // Duplicate by existing title and Gutenberg URL in Study's real catalog
  const dupTitle = findCatalogDuplicates({
    workTitle: 'An Egyptian Princess',
    upstreamUrl: 'https://standardebooks.org/ebooks/georg-ebers/an-egyptian-princess',
  })
  assert.equal(dupTitle.found, true)
  assert.ok(dupTitle.matches.some((m) => m.id === 'an-egyptian-princess'))

  const dupUrlMd = buildIssueMarkdown({
    workTitle: 'Different Title Same Edition',
    upstreamUrl: 'https://www.gutenberg.org/ebooks/5460',
    authorName: 'Georg Ebers',
    authorRights: '1898',
    editionKind: 'Translation of an older work',
    translatorName: 'Eleanor Grove',
    translatorRights: '1905',
    sourceLicense: 'Project Gutenberg (Public Domain)',
    rightsProofUrl: 'https://www.gutenberg.org/policy/license.html',
  })
  const dupReport = await evaluateCorpusIntake(dupUrlMd, { referenceYear: 2026 })
  assert.equal(dupReport.duplicate.found, true)
  assert.deepEqual(dupReport.labels, ['license:auto-ok', 'status:duplicate'])
  assert.ok(!dupReport.labels.includes('status:ready-for-processing'))

  // Online HEAD check with mocked fetchImpl
  const onlineFail = await evaluateCorpusIntake(buildIssueMarkdown(), {
    referenceYear: 2026,
    onlineCheck: true,
    fetchImpl: async () => ({ ok: false, status: 404 }),
  })
  assert.equal(onlineFail.online.status, 404)
  assert.equal(onlineFail.decision, 'needs-review')
})

test('intake-check CLI writes report JSON, checklist Markdown, and GitHub Actions outputs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'minnex-intake-cli-'))
  try {
    const issueFile = join(dir, 'issue.md')
    const jsonOut = join(dir, 'report.json')
    const commentOut = join(dir, 'comment.md')
    const ghOut = join(dir, 'gh-output.txt')
    writeFileSync(issueFile, buildIssueMarkdown(), 'utf8')

    let stdout = ''
    let stderr = ''
    const exitCode = await runIntakeCli([
      '--issue-body-file', issueFile,
      '--reference-year', '2026',
      '--output-json', jsonOut,
      '--output-comment', commentOut,
      '--github-output', ghOut,
      '--json',
    ], {
      stdout: { write: (chunk) => { stdout += chunk } },
      stderr: { write: (chunk) => { stderr += chunk } },
    })
  assert.equal(exitCode, 0)
  assert.equal(stderr, '')
  assert.equal(JSON.parse(stdout).decision, 'auto-ok')

  const report = JSON.parse(readFileSync(jsonOut, 'utf8'))
  assert.equal(report.decision, 'auto-ok')
  assert.deepEqual(report.labels, ['license:auto-ok', 'status:ready-for-processing'])
  assert.ok(readFileSync(commentOut, 'utf8').includes(INTAKE_COMMENT_SENTINEL))
  const ghLines = readFileSync(ghOut, 'utf8')
  assert.match(ghLines, /decision=auto-ok/u)
  assert.match(ghLines, /labels_csv=license:auto-ok,status:ready-for-processing/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('validateStudyArtifact handles invalid root payloads and unknown formats gracefully', () => {
  const nullResult = validateStudyArtifact({ data: null })
  assert.equal(nullResult.valid, false)
  assert.equal(nullResult.errors[0].code, 'invalid_root')

  const unknownFormat = validateStudyArtifact({ data: { format: 'minnex.unknown/99' } })
  assert.equal(unknownFormat.valid, false)
  assert.equal(unknownFormat.errors[0].code, 'unknown_format')
})

test('suggest-corpus.yml headings stay aligned with parser and intake-check subprocess runs cleanly', () => {
  const templateYaml = readFileSync(join(REPO_ROOT, '.github', 'ISSUE_TEMPLATE', 'suggest-corpus.yml'), 'utf8')
  assert.match(templateYaml, /label: Work title/u)
  assert.match(templateYaml, /label: Original author death year or open license/u)
  assert.match(templateYaml, /label: Translator \/ critical editor death year or open license/u)
  assert.match(templateYaml, /label: Source \/ transcription license/u)

  const cliOut = execFileSync(
    process.execPath,
    [join(REPO_ROOT, 'scripts', 'catalog', 'intake-check.mjs'), '--stdin', '--reference-year', '2026', '--json'],
    { input: buildIssueMarkdown(), encoding: 'utf8' },
  )
  const parsed = JSON.parse(cliOut)
  assert.equal(parsed.decision, 'auto-ok')
  assert.deepEqual(parsed.labels, ['license:auto-ok', 'status:ready-for-processing'])
})
