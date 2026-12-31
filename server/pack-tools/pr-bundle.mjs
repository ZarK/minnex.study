// GitHub PR bundle exporter (`minnex-study pack submit`) and automated verifier
// (`scripts/catalog/verify-pr-bundle.mjs`) for `Minnexapp/study-packs`.
//
// Security & copyright invariant:
//   - NEVER copies upstream book prose (`edition-*.json`, `.epub`, `.txt`, `.html`, `.xml`, `.usfm`,
//     `study-chapters/1`) into a PR bundle; pins upstream HTTPS URL + SHA-256 + byte size instead.
//   - Strictly refuses `trustTier: 'local'`, `LicenseRef-User-Personal`, NC/ND licenses,
//     prose excerpts in names packs, and sub-threshold quality reports (< 0.90 coverage or < 0.95 correctness).

import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'

import { assertSafeHttpsFeedUrl } from '../catalog/catalog-registry.mjs'
import { evaluateCorpusIntake, inspectHttpsUrl } from '../contracts/corpus-license-intake.mjs'
import { hasNcOrNdTerms, isSafePackRelativePath, validateStudyArtifact } from '../contracts/validate-study-artifact.mjs'
import { STUDY_CHAPTERS_FORMAT } from '../corpus/local-corpus-adapter.mjs'
import { NAME_PACK_THRESHOLDS } from '../corpus/work-names.mjs'
import { USER_PERSONAL_SPDX } from '../resource-packs.mjs'
import { QUALITY_REPORT_FORMAT, WORK_NAMES_V4_FORMAT } from './local-extractor.mjs'
import { verifyPackWorkspace } from './pack-workspace.mjs'

export const CATALOG_ENTRY_FORMAT = 'minnex.study-catalog-entry/1'

const SHA256_RE = /^[0-9a-f]{64}$/u
const FORBIDDEN_PROSE_EXT_RE = /\.(?:epub|txt|text|html|xhtml|htm|xml|tei|usfm|sfm|zip|minnexpack|pdf|mobi|azw3)$/iu
const MAX_UPSTREAM_VERIFY_BYTES = 50 * 1024 * 1024

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

async function atomicWriteBuffer(filePath, buffer) {
  await mkdir(resolve(filePath, '..'), { recursive: true })
  const tmp = `${filePath}.${randomUUID()}.tmp`
  try {
    await writeFile(tmp, buffer)
    await rename(tmp, filePath)
  } finally {
    await rm(tmp, { force: true }).catch(() => undefined)
  }
}

async function listRelativeFiles(rootDir, prefix = '') {
  const results = []
  const entries = await readdir(join(rootDir, prefix), { withFileTypes: true })
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isSymbolicLink()) {
      results.push({ path: rel, isSymlink: true })
      continue
    }
    if (entry.isDirectory()) {
      results.push(...(await listRelativeFiles(rootDir, rel)))
    } else if (entry.isFile()) {
      results.push({ path: rel, isSymlink: false })
    }
  }
  return results
}

function buildSubmissionMarkdown({ entry, namesDoc, qualityReport }) {
  const counts = namesDoc.counts
  const covPct = typeof qualityReport.coverage === 'number' ? `${(qualityReport.coverage * 100).toFixed(1)}%` : 'n/a'
  const corrPct = typeof qualityReport.correctness === 'number' ? `${(qualityReport.correctness * 100).toFixed(1)}%` : 'n/a'
  const lines = [
    `# Catalog Submission: ${entry.title}`,
    '',
    '## Work & Rights Summary',
    '',
    '| Field | Value |',
    '| --- | --- |',
    `| Work ID | \`${entry.workId}\` |`,
    `| World | \`${entry.worldId}\` |`,
    `| Author | ${entry.rights.author || 'Unknown'}${entry.rights.authorDied ? ` (died ${entry.rights.authorDied})` : ''} |`,
    ...(entry.rights.translator ? [`| Translator | ${entry.rights.translator}${entry.rights.translatorDied ? ` (died ${entry.rights.translatorDied})` : ''} |`] : []),
    `| License (SPDX) | \`${entry.pack.license.spdx}\` |`,
    `| Rights proof | ${entry.rights.rightsProofUrl || entry.upstream.url} |`,
    `| Upstream URL | ${entry.upstream.url} |`,
    `| Upstream SHA-256 | \`${entry.upstream.sha256}\` (${entry.upstream.bytes.toLocaleString('en-US')} bytes) |`,
    '',
    '## Extracted Names & Quality (Zero Prose Excerpts)',
    '',
    `- **People:** ${counts.people}`,
    `- **Places:** ${counts.places} (${counts.located ?? 0} located)`,
    `- **Events:** ${counts.events}`,
    `- **Groups:** ${counts.groups}`,
    `- **Person–place relations:** ${counts.relations ?? (namesDoc.relations?.length ?? 0)}`,
    `- **Coverage:** ${covPct} (threshold >= ${(NAME_PACK_THRESHOLDS.coverage * 100).toFixed(0)}%)`,
    `- **Correctness:** ${corrPct} (threshold >= ${(NAME_PACK_THRESHOLDS.correctness * 100).toFixed(0)}%)`,
    '',
    '## Bundle Contents',
    '',
    '- `catalog-entry.json` (pinned upstream source URL + SHA-256 + catalog metadata; zero book prose)',
    `- \`${entry.namesAsset.file}\` (\`${namesDoc.format}\`, SHA-256 \`${entry.namesAsset.sha256}\`)`,
    '- `quality-report.json` (Stage 4 coverage & correctness audit)',
    '- `SUBMISSION.md` (this summary)',
    '',
    '## Verification',
    '',
    '```bash',
    'node scripts/catalog/verify-pr-bundle.mjs ./pr-bundle --verify-upstream',
    '```',
    '',
  ]
  return `${lines.join('\n')}\n`
}

/**
 * 6. `minnex-study pack submit <dir> --out <bundle-dir>`
 * Strictly refuses local/personal packs and exports a zero-prose GitHub PR bundle.
 */
export async function submitPackBundle(rawDir, { outDir, referenceYear = undefined } = {}) {
  if (!outDir || !String(outDir).trim()) {
    throw new Error('Specify a destination directory with --out <bundle-dir>.')
  }
  const dir = resolve(String(rawDir ?? '.'))
  const bundleDir = resolve(String(outDir))

  const project = JSON.parse(await readFile(join(dir, 'pack-project.json'), 'utf8'))
  const corpus = JSON.parse(await readFile(join(dir, 'corpus.json'), 'utf8'))

  if (
    project.trustTier === 'local'
    || corpus.trustTier === 'local'
    || project.license?.spdx === USER_PERSONAL_SPDX
    || corpus.license?.spdx === USER_PERSONAL_SPDX
  ) {
    return {
      ok: false,
      dir,
      bundleDir,
      errors: [
        {
          path: 'trustTier',
          code: 'local_pack_submit_refused',
          message: 'Private local packs (trustTier: "local" / LicenseRef-User-Personal) cannot be exported for public catalog submission.',
          hint: 'Keep personal books private in ~/Minnex/Study/local-packs/, or initialize a verified public-domain workspace without --local.',
        },
      ],
    }
  }

  const verified = await verifyPackWorkspace(dir, { strictPublic: true, referenceYear })
  if (!verified.valid) {
    return {
      ok: false,
      dir,
      bundleDir,
      errors: verified.errors,
      warnings: verified.warnings,
    }
  }

  const namesFile = typeof corpus.namesAsset === 'string'
    ? corpus.namesAsset
    : corpus.namesAsset?.path
  const namesBytes = await readFile(join(dir, ...namesFile.split('/')))
  const namesDoc = JSON.parse(namesBytes.toString('utf8'))
  const namesSha256 = sha256Buffer(namesBytes)

  let qualityReport
  try {
    qualityReport = JSON.parse(await readFile(join(dir, 'quality-report.json'), 'utf8'))
  } catch {
    qualityReport = {
      format: QUALITY_REPORT_FORMAT,
      workId: corpus.workId,
      editionId: namesDoc.editionId,
      worldId: corpus.worldId,
      measuredAt: namesDoc.builtAt,
      model: namesDoc.model ?? { id: 'unknown', via: 'local' },
      thresholds: { ...NAME_PACK_THRESHOLDS },
      passed: true,
      chapters: namesDoc.quality.chapters ?? [],
      reference: namesDoc.quality.reference ?? { names: 0, recurring: 0 },
      coverage: namesDoc.quality.coverage,
      correctness: namesDoc.quality.correctness,
      checkedEntries: namesDoc.quality.checkedEntries ?? 0,
      missed: [],
      counts: namesDoc.counts,
    }
  }

  const version = project.version || new Date().toISOString().slice(0, 10)
  const namesOutFile = `${corpus.workId}.names.json`
  const namesReleaseUrl = `https://github.com/minnexapp/study-packs/releases/download/${corpus.workId}-${version}/${namesOutFile}`

  const catalogEntry = {
    format: CATALOG_ENTRY_FORMAT,
    workId: corpus.workId,
    editionId: namesDoc.editionId,
    worldId: corpus.worldId,
    title: corpus.title,
    trustTier: 'official',
    submittedAt: new Date().toISOString().replace(/\.\d+Z$/u, 'Z'),
    upstream: {
      url: project.sourceUrl,
      sha256: project.sourceSha256,
      bytes: project.sourceBytes,
      filename: project.sourceFilename || `${corpus.workId}.source`,
    },
    rights: {
      author: project.author || (Array.isArray(corpus.author) ? corpus.author.join(', ') : corpus.author) || 'Unknown',
      authorDied: project.authorDied || '',
      translator: project.translator || '',
      translatorDied: project.translatorDied || '',
      spdx: corpus.license.spdx,
      rightsProofUrl: project.rightsProofUrl || project.sourceUrl,
    },
    namesAsset: {
      file: namesOutFile,
      format: namesDoc.format,
      sha256: namesSha256,
      bytes: namesBytes.length,
    },
    pack: {
      id: corpus.workId,
      version,
      title: corpus.title,
      summary: corpus.summary || `${corpus.title}.`,
      worldId: corpus.worldId,
      trustTier: 'official',
      packKind: 'corpus',
      category: corpus.category || 'other-books',
      language: corpus.language || corpus.editions?.[0]?.language || 'eng',
      languageName: project.languageName || 'English',
      sourceName: project.intakeReport?.host?.label || 'Public-domain archive',
      sourceUrl: project.sourceUrl,
      estimatedDownloadBytes: project.sourceBytes + namesBytes.length,
      requiredDiskBytes: (project.sourceBytes + namesBytes.length) * 2,
      license: corpus.license,
      assets: [
        {
          id: 'source-text',
          name: project.sourceFilename || `${corpus.workId}.source`,
          path: `upstream/${project.sourceFilename || `${corpus.workId}.source`}`,
          url: project.sourceUrl,
          sha256: project.sourceSha256,
          bytes: project.sourceBytes,
          role: 'text',
        },
        {
          id: 'names',
          name: namesOutFile,
          path: namesOutFile,
          url: namesReleaseUrl,
          sha256: namesSha256,
          bytes: namesBytes.length,
          mediaType: 'application/json',
          role: 'names',
        },
      ],
    },
  }

  const submissionMarkdown = buildSubmissionMarkdown({ entry: catalogEntry, namesDoc, qualityReport })

  await mkdir(bundleDir, { recursive: true })
  await atomicWriteBuffer(join(bundleDir, 'catalog-entry.json'), Buffer.from(`${JSON.stringify(catalogEntry, null, 2)}\n`, 'utf8'))
  await atomicWriteBuffer(join(bundleDir, namesOutFile), namesBytes)
  await atomicWriteBuffer(join(bundleDir, 'quality-report.json'), Buffer.from(`${JSON.stringify(qualityReport, null, 2)}\n`, 'utf8'))
  await atomicWriteBuffer(join(bundleDir, 'SUBMISSION.md'), Buffer.from(submissionMarkdown, 'utf8'))

  return {
    ok: true,
    dir,
    bundleDir,
    workId: corpus.workId,
    files: ['catalog-entry.json', namesOutFile, 'quality-report.json', 'SUBMISSION.md'],
    upstream: catalogEntry.upstream,
    namesAsset: catalogEntry.namesAsset,
    quality: {
      coverage: qualityReport.coverage,
      correctness: qualityReport.correctness,
      passed: true,
    },
  }
}

function renderPrReviewMarkdown(report) {
  const statusIcon = report.valid ? 'PASS' : 'FAIL'
  const lines = [
    '<!-- minnex-study-pr-bundle-check -->',
    `## Study Catalog PR Bundle Check: **${statusIcon}**`,
    '',
    `- **Bundle:** \`${report.bundleDir}\``,
    ...(report.workId ? [`- **Work ID:** \`${report.workId}\``] : []),
    ...(report.summary?.licenseSpdx ? [`- **License:** \`${report.summary.licenseSpdx}\``] : []),
    ...(report.summary?.upstreamUrl ? [`- **Upstream URL:** ${report.summary.upstreamUrl}`] : []),
    ...(report.summary?.upstreamVerified !== null && report.summary?.upstreamVerified !== undefined
      ? [`- **Upstream SHA-256 download check:** ${report.summary.upstreamVerified ? 'Verified' : 'Failed'}`]
      : []),
    ...(report.summary?.counts
      ? [`- **Extracted entities:** ${report.summary.counts.people} people, ${report.summary.counts.places} places (${report.summary.counts.located ?? 0} located), ${report.summary.counts.events} events, ${report.summary.counts.groups} groups, ${report.summary.counts.relations ?? 0} relations`]
      : []),
    ...(report.summary?.coverage !== null && report.summary?.coverage !== undefined
      ? [`- **Quality:** coverage **${(report.summary.coverage * 100).toFixed(1)}%** (>= 90%), correctness **${((report.summary.correctness ?? 0) * 100).toFixed(1)}%** (>= 95%)`]
      : []),
    '',
  ]

  if (report.errors.length > 0) {
    lines.push('### Blocking errors', '')
    for (const err of report.errors) {
      lines.push(`- **${err.code}** (\`${err.path}\`): ${err.message}${err.hint ? ` _(${err.hint})_` : ''}`)
    }
    lines.push('')
  }
  if (report.warnings.length > 0) {
    lines.push('### Warnings', '')
    for (const warn of report.warnings) {
      lines.push(`- **${warn.code}** (\`${warn.path}\`): ${warn.message}`)
    }
    lines.push('')
  }
  if (report.valid) {
    lines.push('All contract, zero-prose, licensing, checksum, and Stage 4 quality checks passed.')
  }
  return `${lines.join('\n')}\n`
}

/**
 * Automated PR CI verifier for `Minnexapp/study-packs` submission bundles.
 */
export async function verifyPrBundle(rawBundleDir, {
  verifyUpstream = false,
  fetchImpl = fetch,
  lookupImpl = undefined,
  referenceYear = undefined,
} = {}) {
  const bundleDir = resolve(String(rawBundleDir ?? '.'))
  const errors = []
  const warnings = []

  const addError = (path, code, message, hint = '') => {
    errors.push({ path, code, message, ...(hint ? { hint } : {}) })
  }
  const addWarning = (path, code, message, hint = '') => {
    warnings.push({ path, code, message, ...(hint ? { hint } : {}) })
  }

  let dirReal
  try {
    const st = await lstat(bundleDir)
    if (!st.isDirectory() || st.isSymbolicLink()) {
      addError('$', 'invalid_bundle_dir', 'PR bundle path must be a regular directory.')
      const report = { ok: false, valid: false, bundleDir, workId: null, errors, warnings, summary: {} }
      return { ...report, markdown: renderPrReviewMarkdown(report) }
    }
    dirReal = await realpath(bundleDir)
  } catch (error) {
    addError('$', 'bundle_not_found', `Bundle directory could not be opened: ${error.message}`)
    const report = { ok: false, valid: false, bundleDir, workId: null, errors, warnings, summary: {} }
    return { ...report, markdown: renderPrReviewMarkdown(report) }
  }

  // 1. Scan every file in the bundle: refuse symlinks, unsafe paths, and ANY upstream book prose!
  const listed = await listRelativeFiles(dirReal)
  for (const item of listed) {
    if (item.isSymlink) {
      addError(item.path, 'symlink_forbidden', `Symlink "${item.path}" is not allowed inside a PR bundle.`)
      continue
    }
    if (!isSafePackRelativePath(item.path)) {
      addError(item.path, 'unsafe_file_path', `File path "${item.path}" violates cross-OS pack path rules.`)
      continue
    }
    if (FORBIDDEN_PROSE_EXT_RE.test(item.path) || /^sources\//iu.test(item.path) || /^edition-/iu.test(item.path)) {
      addError(item.path, 'prose_file_forbidden', `Upstream book prose file "${item.path}" must never be committed in a PR bundle.`, 'Pin the upstream HTTPS URL and SHA-256 in catalog-entry.json instead.')
      continue
    }
    if (extname(item.path).toLowerCase() === '.json') {
      try {
        const parsed = JSON.parse(await readFile(join(dirReal, ...item.path.split('/')), 'utf8'))
        if (parsed?.format === STUDY_CHAPTERS_FORMAT || Array.isArray(parsed?.books)) {
          addError(item.path, 'prose_chapters_forbidden', `Chaptered prose file "${item.path}" must never be committed in a PR bundle.`)
        }
      } catch {
        // Individual JSON parsers below will report exact syntax errors.
      }
    }
  }

  // 2. Read & validate catalog-entry.json
  let entry = null
  try {
    entry = JSON.parse(await readFile(join(dirReal, 'catalog-entry.json'), 'utf8'))
  } catch (error) {
    addError('catalog-entry.json', 'missing_or_invalid_catalog_entry', `Could not read catalog-entry.json: ${error.message}`)
    const report = { ok: false, valid: false, bundleDir, workId: null, errors, warnings, summary: {} }
    return { ...report, markdown: renderPrReviewMarkdown(report) }
  }

  if (entry.format !== CATALOG_ENTRY_FORMAT) {
    addError('catalog-entry.json:format', 'invalid_format', `Expected format "${CATALOG_ENTRY_FORMAT}", found "${entry.format}".`)
  }
  if (entry.trustTier !== 'official') {
    addError('catalog-entry.json:trustTier', 'trust_tier_must_be_official', 'Catalog PR submissions must have trustTier: "official".')
  }
  if (!entry.pack || typeof entry.pack !== 'object') {
    addError('catalog-entry.json:pack', 'missing_pack', 'catalog-entry.json must contain a pack object.')
  } else {
    const syntheticCatalog = {
      format: 'minnex.catalog/1',
      id: 'study-catalog-pr-check',
      title: 'Minnex Study Catalog PR Check',
      version: entry.pack.version || '1.0.0',
      trustTier: 'official',
      publisher: {
        name: 'Minnex Study',
        homepage: 'https://github.com/minnexapp/study-packs',
      },
      packs: [entry.pack],
    }
    const catalogValidation = validateStudyArtifact({
      format: 'minnex.catalog/1',
      data: syntheticCatalog,
      trustTier: 'official',
    })
    for (const err of catalogValidation.errors) addError(`catalog-entry.json:${err.path}`, err.code, err.message, err.hint)
    for (const warn of catalogValidation.warnings) addWarning(`catalog-entry.json:${warn.path}`, warn.code, warn.message, warn.hint)
  }

  if (!inspectHttpsUrl(entry.upstream?.url).valid) {
    addError('catalog-entry.json:upstream.url', 'upstream_url_invalid', 'upstream.url must be a valid public https:// URL.')
  }
  if (!SHA256_RE.test(entry.upstream?.sha256 ?? '')) {
    addError('catalog-entry.json:upstream.sha256', 'upstream_sha256_invalid', 'upstream.sha256 must be a 64-character lowercase hex digest.')
  }
  if (!Number.isInteger(entry.upstream?.bytes) || entry.upstream.bytes <= 0) {
    addError('catalog-entry.json:upstream.bytes', 'upstream_bytes_invalid', 'upstream.bytes must be a positive integer.')
  }

  if (entry.pack?.license) {
    if (entry.pack.license.spdx === USER_PERSONAL_SPDX) {
      addError('catalog-entry.json:pack.license.spdx', 'license_personal_not_allowed', 'LicenseRef-User-Personal is forbidden in official PR bundles.')
    }
    if (hasNcOrNdTerms(entry.pack.license)) {
      addError('catalog-entry.json:pack.license.spdx', 'license_nc_nd_forbidden', 'NC and ND licenses are forbidden in official PR bundles.')
    }
  }

  if (entry.rights) {
    const intake = await evaluateCorpusIntake({
      workTitle: entry.title || '',
      upstreamUrl: entry.upstream?.url || '',
      authorName: entry.rights.author || '',
      authorRights: entry.rights.authorDied || entry.rights.spdx || '',
      editionKind: entry.rights.translator || entry.rights.translatorDied ? 'Translation' : 'Original language text',
      translatorName: entry.rights.translator || '',
      translatorRights: entry.rights.translatorDied || '',
      sourceLicense: entry.rights.spdx || entry.pack?.license?.spdx || '',
      rightsProofUrl: entry.rights.rightsProofUrl || entry.upstream?.url || '',
      attestations: { checkedCount: 4, totalCount: 4, allChecked: true, items: [] },
    }, {
      ...(Number.isInteger(referenceYear) ? { referenceYear } : {}),
    })
    if (intake.checks.author.status === 'fail') {
      addError('catalog-entry.json:rights.authorDied', intake.checks.author.code, intake.checks.author.message)
    }
    if (intake.checks.translator.status === 'fail') {
      addError('catalog-entry.json:rights.translatorDied', intake.checks.translator.code, intake.checks.translator.message)
    }
  }

  // 3. Read & validate <workId>.names.json
  const namesFile = entry.namesAsset?.file || `${entry.workId}.names.json`
  let namesDoc = null
  if (!isSafePackRelativePath(namesFile)) {
    addError('catalog-entry.json:namesAsset.file', 'unsafe_file_path', `Unsafe namesAsset file path "${namesFile}".`)
  } else {
    const namesPath = resolve(dirReal, ...namesFile.split('/'))
    if (!namesPath.startsWith(`${dirReal}${sep}`)) {
      addError('catalog-entry.json:namesAsset.file', 'path_escape', 'namesAsset path escapes bundle directory.')
    } else {
      try {
        const namesBytes = await readFile(namesPath)
        const actualSha = sha256Buffer(namesBytes)
        if (entry.namesAsset?.sha256 && actualSha !== entry.namesAsset.sha256) {
          addError(namesFile, 'names_sha256_mismatch', `${namesFile} SHA-256 (${actualSha}) does not match catalog-entry.json (${entry.namesAsset.sha256}).`)
        }
        if (entry.namesAsset?.bytes && namesBytes.length !== entry.namesAsset.bytes) {
          addError(namesFile, 'names_bytes_mismatch', `${namesFile} size (${namesBytes.length}) does not match catalog-entry.json (${entry.namesAsset.bytes}).`)
        }
        namesDoc = JSON.parse(namesBytes.toString('utf8'))
        const namesValidation = validateStudyArtifact({
          format: WORK_NAMES_V4_FORMAT,
          data: namesDoc,
          trustTier: 'official',
        })
        for (const err of namesValidation.errors) addError(`${namesFile}:${err.path}`, err.code, err.message, err.hint)
        for (const warn of namesValidation.warnings) addWarning(`${namesFile}:${warn.path}`, warn.code, warn.message, warn.hint)

        if (namesDoc.workId !== entry.workId) {
          addError(`${namesFile}:workId`, 'work_id_mismatch', `names pack workId "${namesDoc.workId}" does not match catalog-entry.json "${entry.workId}".`)
        }
        if (typeof namesDoc.quality?.coverage !== 'number' || namesDoc.quality.coverage < NAME_PACK_THRESHOLDS.coverage) {
          addError(`${namesFile}:quality.coverage`, 'quality_threshold_failed', `Coverage (${namesDoc.quality?.coverage ?? 'missing'}) is below the required ${NAME_PACK_THRESHOLDS.coverage} threshold.`)
        }
        if (typeof namesDoc.quality?.correctness !== 'number' || namesDoc.quality.correctness < NAME_PACK_THRESHOLDS.correctness) {
          addError(`${namesFile}:quality.correctness`, 'quality_threshold_failed', `Correctness (${namesDoc.quality?.correctness ?? 'missing'}) is below the required ${NAME_PACK_THRESHOLDS.correctness} threshold.`)
        }
      } catch (error) {
        addError(namesFile, 'missing_or_invalid_names_pack', `Could not read ${namesFile}: ${error.message}`)
      }
    }
  }

  // 4. Read & validate quality-report.json
  let qualityReport = null
  try {
    qualityReport = JSON.parse(await readFile(join(dirReal, 'quality-report.json'), 'utf8'))
    if (qualityReport.format !== QUALITY_REPORT_FORMAT) {
      addError('quality-report.json:format', 'invalid_format', `Expected "${QUALITY_REPORT_FORMAT}", found "${qualityReport.format}".`)
    }
    if (qualityReport.workId !== entry.workId) {
      addError('quality-report.json:workId', 'work_id_mismatch', `quality-report.json workId "${qualityReport.workId}" does not match "${entry.workId}".`)
    }
    if (typeof qualityReport.coverage !== 'number' || qualityReport.coverage < NAME_PACK_THRESHOLDS.coverage) {
      addError('quality-report.json:coverage', 'quality_threshold_failed', `quality-report.json coverage (${qualityReport.coverage ?? 'missing'}) is below ${NAME_PACK_THRESHOLDS.coverage}.`)
    }
    if (typeof qualityReport.correctness !== 'number' || qualityReport.correctness < NAME_PACK_THRESHOLDS.correctness) {
      addError('quality-report.json:correctness', 'quality_threshold_failed', `quality-report.json correctness (${qualityReport.correctness ?? 'missing'}) is below ${NAME_PACK_THRESHOLDS.correctness}.`)
    }
    if (qualityReport.passed !== true) {
      addError('quality-report.json:passed', 'quality_not_passed', 'quality-report.json must report passed: true.')
    }
  } catch (error) {
    addError('quality-report.json', 'missing_or_invalid_quality_report', `Could not read quality-report.json: ${error.message}`)
  }

  // 5. Optional upstream download & SHA-256 verification (--verify-upstream)
  let upstreamVerified = null
  if (verifyUpstream && inspectHttpsUrl(entry.upstream?.url).valid) {
    try {
      const { url } = await assertSafeHttpsFeedUrl(entry.upstream.url, lookupImpl ? { lookupImplementation: lookupImpl } : {})
      const response = await fetchImpl(url.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(20_000),
      })
      if (!response.ok) {
        upstreamVerified = false
        addError('upstream.url', 'upstream_download_failed', `Upstream URL returned HTTP ${response.status}.`)
      } else {
        const buffer = Buffer.from(await response.arrayBuffer())
        if (buffer.length > MAX_UPSTREAM_VERIFY_BYTES) {
          upstreamVerified = false
          addError('upstream.bytes', 'upstream_too_large', 'Upstream download exceeded 50 MB verification limit.')
        } else {
          const actualSha = sha256Buffer(buffer)
          const shaOk = actualSha === entry.upstream.sha256
          const bytesOk = buffer.length === entry.upstream.bytes
          upstreamVerified = shaOk && bytesOk
          if (!shaOk) {
            addError('upstream.sha256', 'upstream_sha256_mismatch', `Downloaded upstream SHA-256 (${actualSha}) does not match pinned (${entry.upstream.sha256}).`)
          }
          if (!bytesOk) {
            addError('upstream.bytes', 'upstream_bytes_mismatch', `Downloaded upstream size (${buffer.length}) does not match pinned (${entry.upstream.bytes}).`)
          }
        }
      }
    } catch (error) {
      upstreamVerified = false
      addError('upstream.url', 'upstream_download_error', `Upstream verification failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const report = {
    ok: errors.length === 0,
    valid: errors.length === 0,
    bundleDir,
    workId: entry.workId ?? null,
    errors,
    warnings,
    summary: {
      title: entry.title ?? null,
      licenseSpdx: entry.pack?.license?.spdx ?? null,
      upstreamUrl: entry.upstream?.url ?? null,
      upstreamVerified,
      counts: namesDoc?.counts ?? null,
      coverage: namesDoc?.quality?.coverage ?? qualityReport?.coverage ?? null,
      correctness: namesDoc?.quality?.correctness ?? qualityReport?.correctness ?? null,
    },
  }

  return {
    ...report,
    markdown: renderPrReviewMarkdown(report),
  }
}
