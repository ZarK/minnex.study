#!/usr/bin/env node
/**
 * Repeatable publisher for verified Minnex Study data packs on Minnexapp/study-packs.
 *
 * Reads exact byte sizes and SHA-256 pins from the Study catalog and reviewed-sources,
 * verifies every local file before upload, creates missing GitHub releases cleanly,
 * uploads assets in bounded batches (skipping unchanged assets unless --clobber is set),
 * and optionally verifies HTTP 200 delivery via HEAD/redirect checks.
 *
 * Examples:
 *   node scripts/release/publish-study-packs.mjs --dry-run
 *   node scripts/release/publish-study-packs.mjs --group texts --group map-packs --group work-names --verify
 *   node scripts/release/publish-study-packs.mjs --group work-names --tag names-2026-12-31 --verify
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { ASSETS as KRANSEN_ASSETS } from '../../server/corpus/sources/kransen-source.mjs'
import { WORK_NAMES_RELEASE, WORK_NAME_PINS } from '../../server/corpus/work-name-pins.mjs'
import { findResourceDefinition } from '../../server/resource-catalog.mjs'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..')
export const DEFAULT_PACKS_REPO = 'Minnexapp/study-packs'
export const DEFAULT_MAP_PACKS_TAG = 'map-packs-2026-12-29'
export const DEFAULT_TEXTS_TAG = 'texts-2026-12-15'
export const ALL_GROUPS = Object.freeze(['map-packs', 'texts', 'work-names'])

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function runGh(args, { allowFailure = false } = {}) {
  const result = spawnSync('gh', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (!allowFailure && result.status !== 0) {
    throw new Error(`gh ${args.join(' ')} failed (exit ${result.status}): ${(result.stderr || result.stdout || '').trim()}`)
  }
  return result
}

function releaseAssetUrl(repo, tag, assetName) {
  return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(assetName)}`
}

/**
 * Collects the verified local files to publish for a release group.
 * Every file is checked against its pinned bytes and SHA-256 digest.
 */
export function buildReleasePlan({
  repoRoot = REPO_ROOT,
  groups = ALL_GROUPS,
  tagOverride = null,
} = {}) {
  if (tagOverride && groups.length !== 1) {
    throw new Error('--tag may only be used when publishing a single --group.')
  }

  const plans = []

  if (groups.includes('map-packs')) {
    const tag = tagOverride ?? DEFAULT_MAP_PACKS_TAG
    const settlementResource = findResourceDefinition('world-settlements')
    const settlementAsset = settlementResource?.assets?.find((asset) => asset.id === 'settlement-claims')
    const realmsResource = findResourceDefinition('wikidata-realms')
    const realmsAsset = realmsResource?.assets?.[0]
    const lineageResource = findResourceDefinition('lineage')
    const lineageAsset = lineageResource?.assets?.[0]

    const assets = [
      settlementAsset && {
        name: settlementAsset.name,
        localPath: path.resolve(repoRoot, settlementAsset.reviewedSource),
        bytes: settlementAsset.bytes,
        sha256: settlementAsset.sha256,
        license: 'CC0-1.0',
        label: 'Reviewed settlement identities and capital periods',
      },
      realmsAsset && {
        name: realmsAsset.name,
        localPath: path.resolve(repoRoot, realmsAsset.reviewedSource),
        bytes: realmsAsset.bytes,
        sha256: realmsAsset.sha256,
        license: 'CC0-1.0',
        label: 'Wikidata realm names and dates snapshot',
      },
      lineageAsset && {
        name: lineageAsset.name,
        localPath: path.resolve(repoRoot, lineageAsset.reviewedSource),
        bytes: lineageAsset.bytes,
        sha256: lineageAsset.sha256,
        license: 'CC0-1.0',
        label: 'Wikidata rulers and families lineage pack',
      },
    ].filter(Boolean)

    plans.push({
      group: 'map-packs',
      tag,
      title: `Minnex Study Offline Map Packs (${tag.replace(/^map-packs-/u, '')})`,
      notes: 'Verified offline map, historical border, terrain relief, settlement claims, realm reconciliation, and lineage packs for Minnex Study.',
      assets,
    })
  }

  if (groups.includes('texts')) {
    const tag = tagOverride ?? DEFAULT_TEXTS_TAG
    const assets = KRANSEN_ASSETS.map((asset) => ({
      name: asset.name,
      localPath: path.resolve(repoRoot, asset.reviewedSource),
      bytes: asset.bytes,
      sha256: asset.sha256,
      license: 'Public Domain',
      label: 'Kransen (Sigrid Undset, 1920) produced text',
    }))

    plans.push({
      group: 'texts',
      tag,
      title: `Minnex Study Public-Domain Produced Texts (${tag.replace(/^texts-/u, '')})`,
      notes: 'Verified public-domain produced text editions prepared by Minnex from National Library of Norway scans. Zero prose from copyrighted works.',
      assets,
    })
  }

  if (groups.includes('work-names')) {
    const tag = tagOverride ?? WORK_NAMES_RELEASE
    const workIds = Object.keys(WORK_NAME_PINS).sort()
    const workNamesDir = path.join(repoRoot, 'reviewed-sources', 'work-names')
    const assets = []

    for (const workId of workIds) {
      const pin = WORK_NAME_PINS[workId]
      assets.push({
        name: `${workId}.names.json`,
        localPath: path.join(workNamesDir, `${workId}.names.json`),
        bytes: pin.bytes,
        sha256: pin.sha256,
        license: pin.license || 'CC0-1.0',
        label: `${workId} names pack (JSON)`,
      })
      if (pin.tei) {
        assets.push({
          name: `${workId}.names.tei.xml`,
          localPath: path.join(workNamesDir, `${workId}.names.tei.xml`),
          bytes: pin.tei.bytes,
          sha256: pin.tei.sha256,
          license: pin.license || 'CC0-1.0',
          label: `${workId} names pack (TEI P5)`,
        })
      }
      if (pin.lpf) {
        assets.push({
          name: `${workId}.places.lpf.json`,
          localPath: path.join(workNamesDir, `${workId}.places.lpf.json`),
          bytes: pin.lpf.bytes,
          sha256: pin.lpf.sha256,
          license: pin.license || 'CC0-1.0',
          label: `${workId} places pack (LPF)`,
        })
      }
    }

    plans.push({
      group: 'work-names',
      tag,
      title: `Minnex Study Work Names Packs (${tag})`,
      notes: `Verified zero-excerpt people, places, events, and groups packs for ${workIds.length} public-domain works (JSON, TEI P5, and Linked Places Format). Identities and coordinates from Wikidata (CC0-1.0).`,
      assets,
    })
  }

  return plans
}

/**
 * Verifies every local asset in a release plan exists and matches its pinned byte length and SHA-256.
 */
export function verifyLocalPlanAssets(plans) {
  const problems = []
  let checked = 0
  for (const plan of plans) {
    for (const asset of plan.assets) {
      checked += 1
      if (!existsSync(asset.localPath)) {
        problems.push(`${plan.tag}/${asset.name}: missing local file ${asset.localPath}`)
        continue
      }
      const stat = statSync(asset.localPath)
      if (stat.size !== asset.bytes) {
        problems.push(`${plan.tag}/${asset.name}: size mismatch (local ${stat.size}, pinned ${asset.bytes})`)
        continue
      }
      const actualHash = sha256File(asset.localPath)
      if (actualHash !== asset.sha256) {
        problems.push(`${plan.tag}/${asset.name}: SHA-256 mismatch (local ${actualHash}, pinned ${asset.sha256})`)
      }
    }
  }
  return { ok: problems.length === 0, checked, problems }
}

function getRemoteReleaseAssets(repo, tag) {
  const view = runGh(['release', 'view', tag, '-R', repo, '--json', 'tagName,assets'], { allowFailure: true })
  if (view.status !== 0) return null
  const parsed = JSON.parse(view.stdout || '{}')
  const map = new Map()
  for (const asset of parsed.assets ?? []) {
    map.set(asset.name, asset.size)
  }
  return map
}

function ensureReleaseExists(repo, plan) {
  const existing = getRemoteReleaseAssets(repo, plan.tag)
  if (existing !== null) return existing
  runGh([
    'release', 'create', plan.tag,
    '-R', repo,
    '--title', plan.title,
    '--notes', plan.notes,
    '--latest=false',
  ])
  return new Map()
}

export async function verifyPublishedUrl(url) {
  const result = spawnSync('curl', ['-sIL', '-o', '/dev/null', '-w', '%{http_code}', url], {
    encoding: 'utf8',
  })
  const status = Number.parseInt((result.stdout || '').trim(), 10)
  return { url, ok: result.status === 0 && status === 200, status }
}

export async function publishPlans(plans, {
  repo = DEFAULT_PACKS_REPO,
  dryRun = false,
  clobber = false,
  batchSize = 20,
  verify = false,
  verifySampleLimit = 10,
} = {}) {
  const localCheck = verifyLocalPlanAssets(plans)
  if (!localCheck.ok) {
    throw new Error(`Local asset verification failed:\n${localCheck.problems.join('\n')}`)
  }

  const summary = []
  for (const plan of plans) {
    const existing = dryRun ? (getRemoteReleaseAssets(repo, plan.tag) ?? new Map()) : ensureReleaseExists(repo, plan)
    const toUpload = []
    const skipped = []

    for (const asset of plan.assets) {
      const remoteSize = existing.get(asset.name)
      if (!clobber && remoteSize === asset.bytes) {
        skipped.push(asset.name)
      } else {
        toUpload.push(asset)
      }
    }

    if (!dryRun && toUpload.length > 0) {
      const totalBatches = Math.ceil(toUpload.length / batchSize)
      for (let i = 0; i < toUpload.length; i += batchSize) {
        const batch = toUpload.slice(i, i + batchSize)
        const batchIndex = Math.floor(i / batchSize) + 1
        console.log(`[${plan.tag}] Uploading batch ${batchIndex}/${totalBatches} (${batch.length} assets)...`)
        runGh([
          'release', 'upload', plan.tag,
          '-R', repo,
          '--clobber',
          ...batch.map((asset) => asset.localPath),
        ])
      }
    }

    const verified = []
    if (verify && !dryRun) {
      const sample = plan.assets.length <= verifySampleLimit
        ? plan.assets
        : [
            plan.assets[0],
            plan.assets[Math.floor(plan.assets.length / 2)],
            plan.assets[plan.assets.length - 1],
          ]
      for (const asset of sample) {
        const check = await verifyPublishedUrl(releaseAssetUrl(repo, plan.tag, asset.name))
        verified.push(check)
        if (!check.ok) {
          throw new Error(`Published asset verification failed for ${check.url} (HTTP ${check.status})`)
        }
      }
    }

    summary.push({
      group: plan.group,
      tag: plan.tag,
      totalAssets: plan.assets.length,
      uploaded: toUpload.length,
      skipped: skipped.length,
      verified,
    })
  }

  return { ok: true, dryRun, repo, checkedLocal: localCheck.checked, releases: summary }
}

/**
 * Renders a complete, zero-em-dash README.md for Minnexapp/study-packs from pinned catalog metadata.
 */
export function renderStudyPacksReadme({
  studyPacksDir = null,
  mapPacksTag = DEFAULT_MAP_PACKS_TAG,
  textsTag = DEFAULT_TEXTS_TAG,
  workNamesTag = WORK_NAMES_RELEASE,
} = {}) {
  const t6 = findResourceDefinition('world-terrain-relief').assets[0]
  const t5 = findResourceDefinition('world-terrain-relief-low').assets[0]
  const ohmOffline = findResourceDefinition('ohm-offline').assets[0]
  const ohmBounds = findResourceDefinition('ohm-boundaries').assets[0]
  const atlasIndexDef = findResourceDefinition('world-atlas-index')
  const atlasIndex = atlasIndexDef?.assets?.[0] ?? null
  const realms = findResourceDefinition('wikidata-realms').assets[0]
  const lineage = findResourceDefinition('lineage').assets[0]
  const settlementClaims = findResourceDefinition('world-settlements').assets.find((a) => a.id === 'settlement-claims')
  const settlementArt = findResourceDefinition('world-settlement-art')?.assets?.[0] ?? null
  const kransen = KRANSEN_ASSETS[0]

  const mapRows = [
    ['World terrain relief (Default, z0-z6)', mapPacksTag, t6.name, t6.bytes, t6.sha256, 'CC-BY-4.0 / Copernicus'],
    ['World terrain relief - Compact (Low, z0-z5)', mapPacksTag, t5.name, t5.bytes, t5.sha256, 'CC-BY-4.0 / Copernicus'],
  ]
  if (studyPacksDir) {
    const attrPath = path.join(studyPacksDir, 'ATTRIBUTION', 'mapterhorn-attribution.json')
    if (existsSync(attrPath)) {
      const attrBytes = readFileSync(attrPath)
      const attrSha = createHash('sha256').update(attrBytes).digest('hex')
      mapRows.push(['Mapterhorn upstream attribution manifest', mapPacksTag, 'mapterhorn-attribution.json', attrBytes.length, attrSha, 'CC-BY-4.0'])
    }
  }
  mapRows.push(
    ['OpenHistoricalMap (offline, Tier 2, z0-z9)', mapPacksTag, ohmOffline.name, ohmOffline.bytes, ohmOffline.sha256, 'CC0-1.0'],
    ['OpenHistoricalMap borders (offline, Tier 1)', mapPacksTag, ohmBounds.name, ohmBounds.bytes, ohmBounds.sha256, 'CC0-1.0'],
  )
  if (atlasIndex) {
    mapRows.push([
      `Pre-built world atlas index (schema v${atlasIndexDef.validator?.schemaVersion ?? 15})`,
      mapPacksTag,
      atlasIndex.name,
      atlasIndex.bytes,
      atlasIndex.sha256,
      'CC-BY-4.0 / CC0-1.0',
    ])
  }
  mapRows.push(
    ['Wikidata realm names and dates snapshot', mapPacksTag, realms.name, realms.bytes, realms.sha256, 'CC0-1.0'],
    ['Wikidata realm names and dates snapshot (previous)', mapPacksTag, 'wikidata-realms-2026-12-30.json', 1688276, '9365b4566afd9052c38b70e0771d68a7d5f0d13c7e1e00d0ebcc8f3613989419', 'CC0-1.0'],
    ['Wikidata rulers and families lineage pack', mapPacksTag, lineage.name, lineage.bytes, lineage.sha256, 'CC0-1.0'],
    ['Wikidata rulers and families lineage pack (previous)', mapPacksTag, 'wikidata-lineage-2026-12-31.json.gz', 4492936, 'b7377d810af0412efb96188e9fccc07408badad3c24ba259ae1ee51f096b51db', 'CC0-1.0'],
    ['Wikidata rulers and families lineage pack (previous)', mapPacksTag, 'wikidata-lineage-2026-12-30.json.gz', 4453376, 'd34c560a96f34239dcb0bbc3c71c94377d4966789d4e34b58ccb97964797da45', 'CC0-1.0'],
    ['Reviewed settlement identities and capital periods', mapPacksTag, settlementClaims.name, settlementClaims.bytes, settlementClaims.sha256, 'CC0-1.0'],
    ...(settlementArt ? [['City and settlement art (2,280 portraits & map decor)', mapPacksTag, settlementArt.name, settlementArt.bytes, settlementArt.sha256, 'AGPL-3.0-or-later / CC0-1.0 / CC-BY-3.0 / CC-BY-SA-3.0-IGO']] : []),
  )

  const textRows = [
    ['Kransen (Sigrid Undset, 1920, Norwegian Bokmål)', textsTag, kransen.name, kransen.bytes, kransen.sha256, 'Public Domain'],
  ]

  const workIds = Object.keys(WORK_NAME_PINS).sort()
  const nameRows = []
  for (const workId of workIds) {
    const pin = WORK_NAME_PINS[workId]
    const lic = pin.license || 'CC0-1.0'
    nameRows.push([workId, workNamesTag, `${workId}.names.json`, pin.bytes, pin.sha256, lic])
    if (pin.tei) nameRows.push([`${workId} (TEI P5)`, workNamesTag, `${workId}.names.tei.xml`, pin.tei.bytes, pin.tei.sha256, lic])
    if (pin.lpf) nameRows.push([`${workId} (LPF)`, workNamesTag, `${workId}.places.lpf.json`, pin.lpf.bytes, pin.lpf.sha256, lic])
  }

  const formatTable = (headers, rows) => [
    `| ${headers.join(' | ')} |`,
    '| --- | --- | --- | ---: | --- | --- |',
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n')

  const readme = [
    '# Minnex Study Packs',
    '',
    'This repository hosts verified offline map, historical atlas, lineage, public-domain produced text, and zero-excerpt corpus names packs for local execution in [Minnex Study](https://github.com/ZarK/minnex.study).',
    '',
    'Minnex Study verifies every downloaded file against the pinned byte size and SHA-256 digest in its resource catalog before activation.',
    '',
    '## Published Map, Lineage, and Historical Atlas Packs',
    '',
    formatTable(['Pack', 'Release Tag', 'Asset', 'Bytes', 'SHA-256', 'License'], mapRows),
    '',
    '## Published Public-Domain Produced Texts',
    '',
    formatTable(['Work', 'Release Tag', 'Asset', 'Bytes', 'SHA-256', 'License'], textRows),
    '',
    `## Published Corpus Work Names Packs (${workIds.length} Works, ${nameRows.length} Assets)`,
    '',
    `Each work publishes three verified zero-excerpt files under \`${workNamesTag}\`: the Minnex Study JSON pack (\`*.names.json\`), a schema-validated TEI P5 standOff document (\`*.names.tei.xml\`), and a schema-validated Linked Places Format FeatureCollection (\`*.places.lpf.json\`).`,
    '',
    formatTable(['Work', 'Release Tag', 'Asset', 'Bytes', 'SHA-256', 'License'], nameRows),
    '',
    '## Upstream Attribution and Notices',
    '',
    '- **World terrain relief (`world-terrain-relief-z6.pmtiles` and `world-terrain-relief-z5.pmtiles`)**: Global Terrarium WebP elevation PMTiles v3 archives (zooms 0-6 with 3,534 land tiles and zooms 0-5 with 1,037 land tiles; open-ocean tiles synthesized cleanly at sea level) extracted from Mapterhorn (`https://download.mapterhorn.com/planet.pmtiles`, 29 December 2026). Copyright Mapterhorn; contains Copernicus DEM GLO-30 data (DLR e.V. 2010-2014, Airbus Defence and Space GmbH 2014-2018, provided under the COPERNICUS full, free and open license by the European Union and ESA) and 151 open national elevation datasets documented in `ATTRIBUTION/mapterhorn-attribution.json` and at `https://mapterhorn.com/attribution/` (`LICENSES/CC-BY-4.0.txt`).',
    '- **OpenHistoricalMap (`ohm-offline.pmtiles` and `ohm-boundaries.sqlite`)**: Global PMTiles v3 MVT vector archive (zooms 0-9, 100,578 tiles, 3.3 million historical features across 10 layers with `start_decdate` and `end_decdate` filtering) and country-level dated boundaries SQLite index built from the 28 December 2026 OpenHistoricalMap planet (`https://planet.openhistoricalmap.org/`). OpenHistoricalMap data is dedicated to the public domain under CC0 1.0 (`LICENSES/CC0-1.0.txt`); feature-level attribution tags are preserved inside the tiles and database where present. Attribution: OpenHistoricalMap contributors (`https://www.openhistoricalmap.org/`).',
    ...(atlasIndex ? [
      `- **Pre-built world atlas index (\`${atlasIndex.name}\`)**: Gzipped SQLite offline spatial and temporal index (schema v${atlasIndexDef.validator?.schemaVersion ?? 15}, ${(atlasIndexDef.validator?.expectedSqliteBytes ?? 240_164_864).toLocaleString('en-US')} bytes uncompressed; 13,765 realm boundaries, 258 present-day countries across 3 zoom registers, 170,150 radiocarbon records, 7,918 settlements, and 537 landmarks) compiled from Cliopatria (Seshat Global History Databank, CC BY 4.0, \`LICENSES/CC-BY-4.0.txt\`), IntCal20/SHCal20/Marine20 (CC BY 4.0), Reba et al. 2016 (CC BY 4.0), Pleiades contributors (CC BY 3.0), ArchaeoGLOBE Project (CC0 1.0, \`LICENSES/CC0-1.0.txt\`), Bird et al. p3k14c (CC0 1.0), Wikidata contributors (CC0 1.0), and Natural Earth (Public Domain).`,
    ] : []),
    '- **Wikidata realms and lineage (`wikidata-realms-2026-12-31.json`, `wikidata-lineage-2027-01-01.json.gz`, and previous `2026-12-31` / `2026-12-30` snapshots)**: Snapshot of historical realm identities, active dates, succession links, rulers, governing offices, biographical places, and family graphs derived from Wikidata (`https://www.wikidata.org/`), dedicated to the public domain under CC0 1.0 (`LICENSES/CC0-1.0.txt`). Attribution: Wikidata contributors.',
    '- **Reviewed settlement claims (`settlement-claims-2026-08-24.json`)**: Curated crosswalk of settlement identities and time-qualified capital periods citing Wikidata, Statistics Norway, Store norske leksikon, and the City of Oslo (short factual fields and citations only; no source text redistributed), released under CC0 1.0 (`LICENSES/CC0-1.0.txt`).',
    '- **Public-domain produced texts (`kransen.txt`)**: *Kransen* by Sigrid Undset (1920, public domain), prepared by Minnex from the National Library of Norway scan (`https://api.nb.no/catalog/v1/iiif/01a7b519975f12c1d19bc7c40e8d2954/manifest`) with measured character error rate (0 errors in 20,361 characters checked word by word against the scan).',
    '- **Corpus work names packs (`*.names.json`, `*.names.tei.xml`, `*.places.lpf.json`)**: Zero-excerpt indexes of people, places, events, and groups printed in public-domain editions, containing no prose excerpts from any book. Entity identifiers and coordinates come from Wikidata contributors under CC0 1.0 (`LICENSES/CC0-1.0.txt`).',
    '',
  ].join('\n')

  if (/\u2014/u.test(readme)) {
    throw new Error('Generated study-packs README.md must not contain em-dashes.')
  }
  return readme
}

function parseCli(argv) {
  const opts = {
    repo: DEFAULT_PACKS_REPO,
    groups: [],
    tagOverride: null,
    dryRun: false,
    clobber: false,
    batchSize: 20,
    verify: false,
    readmeOut: null,
    json: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--repo' && i + 1 < argv.length) opts.repo = argv[++i]
    else if (arg === '--group' && i + 1 < argv.length) opts.groups.push(argv[++i])
    else if (arg === '--tag' && i + 1 < argv.length) opts.tagOverride = argv[++i]
    else if (arg === '--batch-size' && i + 1 < argv.length) opts.batchSize = Number.parseInt(argv[++i], 10)
    else if (arg === '--readme-out' && i + 1 < argv.length) opts.readmeOut = argv[++i]
    else if (arg === '--dry-run') opts.dryRun = true
    else if (arg === '--clobber') opts.clobber = true
    else if (arg === '--verify') opts.verify = true
    else if (arg === '--json') opts.json = true
    else if (arg === '--help' || arg === '-h') opts.help = true
    else throw new Error(`Unknown argument: ${arg}`)
  }
  if (opts.groups.length === 0 || opts.groups.includes('all')) {
    opts.groups = [...ALL_GROUPS]
  }
  for (const group of opts.groups) {
    if (!ALL_GROUPS.includes(group)) {
      throw new Error(`Unknown group "${group}". Expected one of: ${ALL_GROUPS.join(', ')}, all.`)
    }
  }
  if (!Number.isInteger(opts.batchSize) || opts.batchSize < 1) {
    throw new Error('--batch-size must be a positive integer.')
  }
  return opts
}

if (
  process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  try {
    const opts = parseCli(process.argv.slice(2))
    if (opts.help) {
      console.log('Usage: node scripts/release/publish-study-packs.mjs [--group all|map-packs|texts|work-names] [--tag <tag>] [--repo <owner/name>] [--batch-size <n>] [--readme-out <path>] [--dry-run] [--clobber] [--verify] [--json]')
      process.exit(0)
    }
    const plans = buildReleasePlan({
      repoRoot: REPO_ROOT,
      groups: opts.groups,
      tagOverride: opts.tagOverride,
    })
    const result = await publishPlans(plans, opts)
    if (opts.readmeOut) {
      const target = path.resolve(opts.readmeOut)
      const studyPacksDir = path.dirname(target)
      const readmeText = renderStudyPacksReadme({
        studyPacksDir,
        ...(opts.groups.length === 1 && opts.groups[0] === 'work-names' && opts.tagOverride ? { workNamesTag: opts.tagOverride } : {}),
      })
      writeFileSync(target, readmeText, 'utf8')
      result.readmeOut = target
    }
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2))
    } else {
      for (const rel of result.releases) {
        console.log(`${rel.tag} (${rel.group}): total=${rel.totalAssets}, ${opts.dryRun ? 'wouldUpload' : 'uploaded'}=${rel.uploaded}, skipped=${rel.skipped}${rel.verified.length ? `, verified=${rel.verified.length} HTTP 200` : ''}`)
      }
      if (result.readmeOut) console.log(`Wrote README: ${result.readmeOut}`)
    }
  } catch (error) {
    console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
