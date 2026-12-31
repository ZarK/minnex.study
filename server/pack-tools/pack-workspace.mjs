// Contributor workspace lifecycle for `minnex-study pack`:
//   init -> ingest -> extract -> verify -> preview
//
// Shares Wave 1's `local-book-importer.mjs` (zero parser duplication), `corpus-license-intake.mjs`
// (4-point Life+70 & NC/ND pre-check), and `validate-study-artifact.mjs` (canonical contract oracle).

import { createHash, randomUUID } from 'node:crypto'
import { access, lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, extname, join, resolve, sep } from 'node:path'

import { MANIFEST_FILE, PACK_FORMAT } from '@tjalve/minnex-packs'
import { discover } from '@tjalve/minnex-surfaces'

import { assertSafeHttpsFeedUrl, isSafePackFilePath } from '../catalog/catalog-registry.mjs'
import { normalizeLanguage, parseLocalBookUpload, slugifyIdentifier } from '../catalog/local-book-importer.mjs'
import { evaluateCorpusIntake, inspectHttpsUrl } from '../contracts/corpus-license-intake.mjs'
import { hasNcOrNdTerms, validateStudyArtifact } from '../contracts/validate-study-artifact.mjs'
import { STUDY_CHAPTERS_FORMAT, STUDY_CORPUS_FORMAT } from '../corpus/local-corpus-adapter.mjs'
import { isParatextDivision } from '../corpus/name-reading.mjs'
import { NAME_PACK_THRESHOLDS } from '../corpus/work-names.mjs'
import { RESOURCE_CATEGORIES } from '../resource-categories.mjs'
import { LOCAL_PACK_LIMITS, USER_PERSONAL_SPDX, packManifest } from '../resource-packs.mjs'
import { currentStudyPaths } from '../study-paths.mjs'
import { discoverLocalLlmBackends } from './llm-discovery.mjs'
import { QUALITY_REPORT_FORMAT, WORK_NAMES_V4_FORMAT, extractWorkNames } from './local-extractor.mjs'

export const PACK_PROJECT_FORMAT = 'minnex.pack-project/1'

const VALID_CATEGORIES = new Set(RESOURCE_CATEGORIES.map((category) => category.id))
const SHA256_RE = /^[0-9a-f]{64}$/u
const SUPPORTED_SOURCE_EXT_RE = /\.(?:epub|txt|text|md|markdown|html|xhtml|htm|xml|tei|usfm|sfm|zip|minnexpack)$/iu
const MAX_SOURCE_DOWNLOAD_BYTES = 50 * 1024 * 1024

const LICENSE_SPDX_MAP = Object.freeze({
  'cc0': { spdx: 'CC0-1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  'cc0-1.0': { spdx: 'CC0-1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  'cc-by-4.0': { spdx: 'CC-BY-4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
  'cc by 4.0': { spdx: 'CC-BY-4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
  'cc-by-sa-4.0': { spdx: 'CC-BY-SA-4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  'cc by-sa 4.0': { spdx: 'CC-BY-SA-4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  'cc-by-3.0': { spdx: 'CC-BY-3.0', url: 'https://creativecommons.org/licenses/by/3.0/' },
  'cc-by-sa-3.0': { spdx: 'CC-BY-SA-3.0', url: 'https://creativecommons.org/licenses/by-sa/3.0/' },
  'public domain': { spdx: 'LicenseRef-Public-Domain', url: 'https://creativecommons.org/publicdomain/mark/1.0/' },
  'pdm-1.0': { spdx: 'CC0-1.0', url: 'https://creativecommons.org/publicdomain/mark/1.0/' },
  'licenseref-public-domain': { spdx: 'LicenseRef-Public-Domain', url: 'https://creativecommons.org/publicdomain/mark/1.0/' },
})

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

async function fileExists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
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

async function atomicWriteJson(filePath, data) {
  await atomicWriteBuffer(filePath, Buffer.from(`${JSON.stringify(data, null, 2)}\n`, 'utf8'))
}

async function readJsonFile(filePath, label) {
  let raw
  try {
    raw = await readFile(filePath, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Missing required file "${label}" in pack workspace.`)
    throw error
  }
  try {
    return JSON.parse(raw)
  } catch (error) {
    throw new Error(`Invalid JSON in "${label}": ${error.message}`)
  }
}

export function normalizeContributorLicense({ rawLicense, local, rightsProofUrl, sourceUrl, title, author }) {
  const attribution = author
    ? `${title} by ${author}.`
    : `${title}.`

  if (local) {
    return {
      spdx: USER_PERSONAL_SPDX,
      commercial: 'restricted',
      limits: [...LOCAL_PACK_LIMITS],
      attribution: `${attribution} Personal local library copy.`,
      acceptance: 'none',
    }
  }

  const trimmed = String(rawLicense ?? '').trim()
  const lookup = LICENSE_SPDX_MAP[trimmed.toLowerCase()]
  const spdx = lookup?.spdx ?? (trimmed || 'LicenseRef-Public-Domain')
  const url = inspectHttpsUrl(rightsProofUrl).valid
    ? rightsProofUrl.trim()
    : (lookup?.url ?? (inspectHttpsUrl(sourceUrl).valid ? sourceUrl.trim() : 'https://creativecommons.org/publicdomain/mark/1.0/'))
  const ncNd = hasNcOrNdTerms({ spdx, limits: [] })

  return {
    spdx,
    url,
    commercial: ncNd ? 'restricted' : 'allowed',
    limits: ncNd ? ['Restricted terms declared in source license.'] : [],
    attribution,
    acceptance: 'none',
  }
}

function buildWorkspaceReadme(project) {
  const lines = [
    `# ${project.title}`,
    '',
    `- **Work ID:** \`${project.workId}\``,
    `- **World:** \`${project.worldId}\``,
    `- **Trust tier:** \`${project.trustTier}\``,
    `- **License:** \`${project.license.spdx}\``,
    ...(project.author ? [`- **Author:** ${project.author}${project.authorDied ? ` (died ${project.authorDied})` : ''}`] : []),
    ...(project.translator ? [`- **Translator:** ${project.translator}${project.translatorDied ? ` (died ${project.translatorDied})` : ''}`] : []),
    ...(project.sourceUrl ? [`- **Upstream source:** ${project.sourceUrl}`] : []),
    ...(project.sourceSha256 ? [`- **Upstream SHA-256:** \`${project.sourceSha256}\``] : []),
    '',
    '## Next steps',
    '',
    '1. Ingest a book file: `minnex-study pack ingest . --input <book.epub|txt|md|html|xml|usfm>`',
    '2. Extract people, places, and journeys locally: `minnex-study pack extract .`',
    `3. Verify pack contracts: \`minnex-study pack verify .${project.trustTier === 'official' ? ' --strict-public' : ''}\``,
    '4. Preview in Minnex Study: `minnex-study pack preview .`',
    ...(project.trustTier === 'official'
      ? ['5. Export PR submission bundle (no book prose): `minnex-study pack submit . --out ./pr-bundle`']
      : ['Note: Local personal packs (`LicenseRef-User-Personal`) stay private on your device and cannot be submitted to the public catalog.']),
    '',
  ]
  return `${lines.join('\n')}\n`
}

async function fetchUpstreamSource(rawUrl, { fetchImpl = fetch, lookupImpl = undefined, timeoutMs = 15_000 } = {}) {
  const { url } = await assertSafeHttpsFeedUrl(rawUrl, lookupImpl ? { lookupImplementation: lookupImpl } : {})
  const response = await fetchImpl(url.toString(), {
    method: 'GET',
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) {
    throw new Error(`Upstream source answered HTTP ${response.status}.`)
  }
  const arrayBuffer = await response.arrayBuffer()
  const buffer = Buffer.from(arrayBuffer)
  if (buffer.length === 0) throw new Error('Upstream source returned 0 bytes.')
  if (buffer.length > MAX_SOURCE_DOWNLOAD_BYTES) {
    throw new Error('Upstream source exceeds the 50 MB size limit.')
  }
  const urlBase = basename(url.pathname) || 'source.txt'
  const safeFilename = urlBase.replace(/[^A-Za-z0-9._-]+/gu, '-').replace(/^-+|-+$/gu, '') || 'source.txt'
  return {
    filename: safeFilename,
    bytes: buffer.length,
    sha256: sha256Buffer(buffer),
    buffer,
  }
}

/**
 * Rebuilds and writes `minnex.pack.json` from the current workspace files with exact byte sizes & SHA-256 hashes.
 */
async function syncWorkspacePackManifest(dir, project, corpus) {
  const version = project.version || new Date().toISOString().slice(0, 10)
  const filePaths = [{ path: 'corpus.json', role: 'corpus' }]
  for (const edition of corpus.editions ?? []) {
    if (edition.entryAsset && await fileExists(join(dir, ...edition.entryAsset.split('/')))) {
      filePaths.push({ path: edition.entryAsset, role: edition.editionId || 'edition' })
    }
  }
  const namesPath = typeof corpus.namesAsset === 'string'
    ? corpus.namesAsset
    : corpus.namesAsset?.path
  if (namesPath && await fileExists(join(dir, ...namesPath.split('/')))) {
    filePaths.push({ path: namesPath, role: 'names' })
  }

  const releaseBaseUrl = `https://github.com/minnexapp/study-packs/releases/download/${project.workId}-${version}`
  const files = []
  for (const entry of filePaths) {
    const full = join(dir, ...entry.path.split('/'))
    const buffer = await readFile(full)
    files.push({
      path: entry.path,
      bytes: buffer.length,
      sha256: sha256Buffer(buffer),
      role: entry.role,
      ...(project.trustTier !== 'local' ? { url: `${releaseBaseUrl}/${entry.path}` } : {}),
    })
  }

  const packDoc = {
    format: PACK_FORMAT,
    id: project.workId,
    version,
    title: project.title,
    kind: 'corpus',
    engine: 'files',
    capabilities: [],
    origin: project.trustTier === 'local' ? 'local' : 'upstream',
    source: {
      publisher: project.trustTier === 'local'
        ? 'Local library'
        : (project.intakeReport?.host?.label || 'Public-domain contributor'),
      homepage: project.trustTier === 'local'
        ? `local://${project.workId}`
        : (inspectHttpsUrl(project.sourceUrl).valid
            ? project.sourceUrl
            : 'https://github.com/minnexapp/study-packs'),
      revision: version,
    },
    license: project.license,
    files,
  }

  await atomicWriteJson(join(dir, MANIFEST_FILE), packDoc)
  return packDoc
}

/**
 * 1. `minnex-study pack init <dir>`
 */
export async function initPackWorkspace(rawDir, options = {}) {
  const dir = resolve(String(rawDir ?? '.'))
  const local = Boolean(options.local)
  const worldId = slugifyIdentifier(options.world ?? options.worldId ?? 'earth', 'earth')
  const title = String(options.title ?? '').trim() || basename(dir).replace(/[-_]+/gu, ' ').trim() || 'Untitled Work'
  const workId = slugifyIdentifier(options.workId || title, 'work')
  const editionId = `${workId}-main`
  const author = String(options.author ?? '').trim()
  const authorDied = options.authorDied !== undefined && options.authorDied !== null && String(options.authorDied).trim() !== ''
    ? String(options.authorDied).trim()
    : ''
  const translator = String(options.translator ?? '').trim()
  const translatorDied = options.translatorDied !== undefined && options.translatorDied !== null && String(options.translatorDied).trim() !== ''
    ? String(options.translatorDied).trim()
    : ''
  const sourceUrl = String(options.sourceUrl ?? '').trim()
  const rightsProofUrl = String(options.rightsProofUrl ?? '').trim() || sourceUrl
  const rawLicense = String(options.license ?? '').trim()
  const lang = normalizeLanguage(options.language || 'eng')
  const category = VALID_CATEGORIES.has(options.category) ? options.category : 'other-books'

  const startYear = options.startYear !== undefined && options.startYear !== null && String(options.startYear).trim() !== ''
    ? Number.parseInt(String(options.startYear), 10)
    : null
  const endYear = options.endYear !== undefined && options.endYear !== null && String(options.endYear).trim() !== ''
    ? Number.parseInt(String(options.endYear), 10)
    : startYear
  const setting = Number.isInteger(startYear) && Number.isInteger(endYear) && startYear <= endYear
    ? { startTick: startYear, endTick: endYear, startYear, endYear }
    : null

  let intakeReport = null
  if (!local) {
    const editionKind = translator || translatorDied ? 'Translation or modern critical edition' : 'Original language text'
    const submission = {
      workTitle: title,
      originalLanguage: lang.name,
      editionLanguage: lang.name,
      worldAndEra: worldId,
      upstreamUrl: sourceUrl,
      authorName: author,
      authorRights: authorDied || rawLicense,
      editionKind,
      translatorName: translator,
      translatorRights: translatorDied,
      sourceLicense: rawLicense || 'Public Domain',
      rightsProofUrl,
      attestations: { checkedCount: 4, totalCount: 4, allChecked: true, items: [] },
    }
    intakeReport = await evaluateCorpusIntake(submission, {
      ...(Number.isInteger(options.referenceYear) ? { referenceYear: options.referenceYear } : {}),
    })

    const hardFailures = []
    if (intakeReport.checks.url.status === 'fail') hardFailures.push(intakeReport.checks.url.message)
    if (intakeReport.checks.author.status !== 'ok') hardFailures.push(`Author rights: ${intakeReport.checks.author.message}`)
    if (intakeReport.checks.translator.status !== 'ok') hardFailures.push(`Translator rights: ${intakeReport.checks.translator.message}`)
    if (intakeReport.checks.transcription.status !== 'ok') hardFailures.push(`Source license: ${intakeReport.checks.transcription.message}`)
    if (rawLicense && hasNcOrNdTerms({ spdx: rawLicense, limits: [] })) {
      hardFailures.push('Non-Commercial (NC) and No-Derivatives (ND) licenses are not eligible for the official public catalog.')
    }
    if (intakeReport.duplicate.found && !options.allowDuplicate) {
      hardFailures.push(`Duplicate of existing catalog work: ${intakeReport.duplicate.matches[0].id}.`)
    }

    if (hardFailures.length > 0) {
      return {
        ok: false,
        dir,
        workId,
        trustTier: 'official',
        intakeReport,
        errors: hardFailures,
        hint: 'Fix the licensing checks above, or pass --local to create a private device-only pack (LicenseRef-User-Personal).',
      }
    }
  }

  const trustTier = local ? 'local' : 'official'
  const license = normalizeContributorLicense({
    rawLicense: rawLicense || intakeReport?.host?.defaultLicense || '',
    local,
    rightsProofUrl,
    sourceUrl,
    title,
    author,
  })

  await mkdir(dir, { recursive: true })

  let sourceFilename = null
  let sourceSha256 = typeof options.sourceSha256 === 'string' && SHA256_RE.test(options.sourceSha256)
    ? options.sourceSha256
    : null
  let sourceBytes = Number.isInteger(options.sourceBytes) && options.sourceBytes > 0 ? options.sourceBytes : null
  const warnings = []

  if (sourceUrl && inspectHttpsUrl(sourceUrl).valid && !options.noFetch) {
    const shouldAttemptFetch = Boolean(options.fetchSource || options.fetchImpl)
    if (shouldAttemptFetch) {
      try {
        const fetched = await fetchUpstreamSource(sourceUrl, {
          fetchImpl: options.fetchImpl ?? fetch,
          lookupImpl: options.lookupImpl,
        })
        await mkdir(join(dir, 'sources'), { recursive: true })
        await atomicWriteBuffer(join(dir, 'sources', fetched.filename), fetched.buffer)
        sourceFilename = fetched.filename
        sourceSha256 = fetched.sha256
        sourceBytes = fetched.bytes
      } catch (error) {
        if (options.fetchSource) {
          return {
            ok: false,
            dir,
            workId,
            trustTier,
            intakeReport,
            errors: [`Could not fetch --source-url: ${error instanceof Error ? error.message : String(error)}`],
            hint: 'Check the HTTPS URL or pass --no-fetch and supply a local file to `pack ingest --input <file>`.',
          }
        }
        warnings.push(`Could not download --source-url automatically (${error instanceof Error ? error.message : String(error)}). Run \`pack ingest --input <file>\` with your local source file.`)
      }
    }
  }

  const version = new Date().toISOString().slice(0, 10)
  const corpusDoc = {
    format: STUDY_CORPUS_FORMAT,
    worldId,
    workId,
    title,
    author: author || 'Unknown',
    language: lang.code,
    category,
    summary: options.summary || (author ? `${title} by ${author}.` : `${title}.`),
    ...(setting ? { setting } : {}),
    editions: [
      {
        editionId,
        label: translator ? `${lang.name} (${translator})` : `${lang.name} Edition`,
        language: lang.code,
        ...(translator ? { translator } : {}),
        format: 'chaptered-json',
        entryAsset: 'edition-main.json',
      },
    ],
    trustTier,
    license,
  }

  const project = {
    format: PACK_PROJECT_FORMAT,
    version,
    workId,
    editionId,
    worldId,
    title,
    author,
    authorDied,
    translator,
    translatorDied,
    language: lang.code,
    languageName: lang.name,
    category,
    summary: corpusDoc.summary,
    setting,
    trustTier,
    license,
    sourceUrl: sourceUrl || null,
    rightsProofUrl: rightsProofUrl || null,
    sourceFilename,
    sourceSha256,
    sourceBytes,
    createdAt: new Date().toISOString(),
    ingestedAt: null,
    extractedAt: null,
    intakeReport: intakeReport
      ? {
          decision: intakeReport.decision,
          referenceYear: intakeReport.referenceYear,
          cutoffYear: intakeReport.cutoffYear,
          host: intakeReport.host,
          labels: intakeReport.labels,
          checks: intakeReport.checks,
        }
      : null,
    chaptersSummary: null,
    skippedParatext: [],
  }

  await atomicWriteJson(join(dir, 'pack-project.json'), project)
  await atomicWriteJson(join(dir, 'corpus.json'), corpusDoc)
  await atomicWriteBuffer(join(dir, 'README.md'), Buffer.from(buildWorkspaceReadme(project), 'utf8'))

  return {
    ok: true,
    dir,
    workId,
    editionId,
    worldId,
    trustTier,
    license,
    sourceFilename,
    sourceSha256,
    sourceBytes,
    intakeReport,
    warnings,
    files: ['pack-project.json', 'corpus.json', 'README.md', ...(sourceFilename ? [`sources/${sourceFilename}`] : [])],
  }
}

/**
 * 2. `minnex-study pack ingest <dir> [--input <file>]`
 * Uses Wave 1's `parseLocalBookUpload` from `server/catalog/local-book-importer.mjs` (zero parser duplication).
 */
export async function ingestPackWorkspace(rawDir, options = {}) {
  const dir = resolve(String(rawDir ?? '.'))
  const project = await readJsonFile(join(dir, 'pack-project.json'), 'pack-project.json')
  const corpus = await readJsonFile(join(dir, 'corpus.json'), 'corpus.json')

  let inputPath = options.input ? resolve(String(options.input)) : null
  if (!inputPath && project.sourceFilename) {
    const candidate = join(dir, 'sources', project.sourceFilename)
    if (await fileExists(candidate)) inputPath = candidate
  }
  if (!inputPath) {
    const sourcesDir = join(dir, 'sources')
    if (await fileExists(sourcesDir)) {
      const candidates = (await readdir(sourcesDir)).filter((name) => SUPPORTED_SOURCE_EXT_RE.test(name)).sort()
      if (candidates.length === 1) inputPath = join(sourcesDir, candidates[0])
    }
  }
  if (!inputPath) {
    throw new Error('Specify an input book file with --input <file> (or download one into sources/ during `pack init`).')
  }

  const bytes = await readFile(inputPath)
  const filename = basename(inputPath)
  const fileSha256 = sha256Buffer(bytes)

  const parsed = parseLocalBookUpload({
    filename,
    bytes,
    metadata: {
      id: project.workId,
      title: options.title || project.title,
      author: options.author ?? project.author,
      language: options.language || project.language,
      worldId: options.world || project.worldId,
      category: options.category || project.category,
      summary: options.summary || project.summary,
      ...(project.setting ? { setting: { startYear: project.setting.startYear, endYear: project.setting.endYear } } : {}),
    },
  })

  const skippedParatext = []
  const normalizedBooks = parsed.books.map((book) => {
    const paratext = isParatextDivision(book)
    if (paratext) {
      skippedParatext.push({ slug: book.slug, title: book.title, units: book.units.length })
    }
    return {
      slug: book.slug,
      title: book.title,
      ...(paratext ? { paratext: true } : {}),
      units: book.units,
    }
  })

  const narrativeBooks = normalizedBooks.filter((book) => !book.paratext)
  const narrativeUnits = narrativeBooks.reduce((sum, book) => sum + book.units.length, 0)

  const setting = project.setting ?? (parsed.setting
    ? {
        startTick: parsed.setting.startYear,
        endTick: parsed.setting.endYear,
        startYear: parsed.setting.startYear,
        endYear: parsed.setting.endYear,
      }
    : null)

  const editionId = project.editionId || `${project.workId}-main`
  const chapteredDocument = {
    format: STUDY_CHAPTERS_FORMAT,
    workId: project.workId,
    editionId,
    title: parsed.title,
    ...(parsed.author ? { author: parsed.author } : {}),
    language: parsed.language,
    ...(setting ? { setting: { startYear: setting.startYear, endYear: setting.endYear } } : {}),
    dividers: parsed.dividers,
    books: normalizedBooks,
  }

  await atomicWriteJson(join(dir, 'edition-main.json'), chapteredDocument)

  const updatedCorpus = {
    ...corpus,
    format: STUDY_CORPUS_FORMAT,
    worldId: parsed.worldId || project.worldId,
    workId: project.workId,
    title: parsed.title,
    author: parsed.author || project.author || 'Unknown',
    language: parsed.language,
    category: VALID_CATEGORIES.has(parsed.category) ? parsed.category : project.category,
    summary: parsed.summary || project.summary,
    ...(setting ? { setting } : {}),
    editions: [
      {
        editionId,
        label: corpus.editions?.[0]?.label || `${parsed.languageName} Edition`,
        language: parsed.language,
        ...(project.translator ? { translator: project.translator } : {}),
        format: 'chaptered-json',
        entryAsset: 'edition-main.json',
        chapters: normalizedBooks.length,
        units: parsed.totals.units,
        words: parsed.totals.words,
      },
    ],
    trustTier: project.trustTier,
    license: project.license,
  }

  await atomicWriteJson(join(dir, 'corpus.json'), updatedCorpus)

  const updatedProject = {
    ...project,
    title: parsed.title,
    author: parsed.author || project.author,
    language: parsed.language,
    languageName: parsed.languageName,
    category: updatedCorpus.category,
    summary: updatedCorpus.summary,
    setting,
    sourceFilename: filename,
    sourceSha256: project.sourceSha256 || fileSha256,
    sourceBytes: project.sourceBytes || bytes.length,
    sourceFormat: parsed.sourceFormat,
    ingestedAt: new Date().toISOString(),
    chaptersSummary: {
      totalChapters: normalizedBooks.length,
      narrativeChapters: narrativeBooks.length,
      totalUnits: parsed.totals.units,
      narrativeUnits,
      words: parsed.totals.words,
    },
    skippedParatext,
  }

  await atomicWriteJson(join(dir, 'pack-project.json'), updatedProject)
  const packDoc = await syncWorkspacePackManifest(dir, updatedProject, updatedCorpus)

  return {
    ok: true,
    dir,
    workId: updatedProject.workId,
    editionId,
    sourceFormat: parsed.sourceFormat,
    filename,
    sourceSha256: updatedProject.sourceSha256,
    sourceBytes: updatedProject.sourceBytes,
    totals: updatedProject.chaptersSummary,
    chapters: parsed.chapters,
    skippedParatext,
    warnings: parsed.warnings,
    packManifestFiles: packDoc.files.length,
  }
}

/**
 * 3. `minnex-study pack extract <dir>`
 */
export async function extractPackWorkspace(rawDir, options = {}) {
  const dir = resolve(String(rawDir ?? '.'))
  const project = await readJsonFile(join(dir, 'pack-project.json'), 'pack-project.json')
  const corpus = await readJsonFile(join(dir, 'corpus.json'), 'corpus.json')
  const primaryEdition = corpus.editions?.[0]
  if (!primaryEdition?.entryAsset) {
    throw new Error('Workspace has no ingested edition yet. Run `minnex-study pack ingest <dir> --input <file>` first.')
  }
  const chaptersDoc = await readJsonFile(join(dir, ...primaryEdition.entryAsset.split('/')), primaryEdition.entryAsset)

  const discovery = await discoverLocalLlmBackends({
    appsDir: options.appsDir,
    explicitUrl: options.url || null,
    explicitModel: options.model || null,
    allowRemoteExplicit: Boolean(options.url),
    probeDefaults: !options.url,
    fetchImpl: options.fetchImpl ?? fetch,
    env: options.env ?? process.env,
  })

  const backend = discovery.recommended
  if (!backend) {
    return {
      ok: false,
      dir,
      workId: project.workId,
      errors: [
        'No local LLM backend was found (checked Minnex Node, Tensorfold :8010, Ollama :11434, and LM Studio :1234).',
      ],
      hint: 'Start Minnex Node, Ollama, LM Studio, or Tensorfold, or pass --url http://127.0.0.1:<port>/v1 --model <id>.',
    }
  }

  const model = options.model || backend.defaultModel || backend.models?.[0]?.id
  if (!model) {
    return {
      ok: false,
      dir,
      workId: project.workId,
      errors: [`Connected to ${backend.label}, but no model id was reported. Pass --model <id>.`],
      hint: 'Load a chat model in your local runtime or pass --model <model-id>.',
    }
  }

  const cachePath = join(dir, '.cache', 'extract-cache.jsonl')
  const extracted = await extractWorkNames({
    workId: project.workId,
    editionId: primaryEdition.editionId,
    worldId: project.worldId || 'earth',
    title: project.title,
    language: project.language || 'eng',
    setting: project.setting,
    books: chaptersDoc.books ?? [],
    backend,
    model,
    concurrency: options.concurrency ?? 2,
    cachePath,
    resume: options.resume !== false,
    signal: options.signal ?? null,
    onProgress: options.onProgress ?? null,
    runQualityCheck: options.runQualityCheck !== false,
    fetchImpl: options.fetchImpl ?? fetch,
  })

  const namesFilename = `${project.workId}.names.json`
  const namesBuffer = Buffer.from(`${JSON.stringify(extracted.namesPack, null, 2)}\n`, 'utf8')
  const namesSha256 = sha256Buffer(namesBuffer)

  await atomicWriteBuffer(join(dir, namesFilename), namesBuffer)
  await atomicWriteJson(join(dir, 'quality-report.json'), extracted.qualityReport)

  const updatedCorpus = {
    ...corpus,
    namesAsset: {
      path: namesFilename,
      format: WORK_NAMES_V4_FORMAT,
      sha256: namesSha256,
      bytes: namesBuffer.length,
    },
  }
  await atomicWriteJson(join(dir, 'corpus.json'), updatedCorpus)

  const updatedProject = {
    ...project,
    namesFile: namesFilename,
    namesSha256,
    namesBytes: namesBuffer.length,
    extractedAt: new Date().toISOString(),
    extractionModel: { id: model, via: backend.label },
  }
  await atomicWriteJson(join(dir, 'pack-project.json'), updatedProject)
  await syncWorkspacePackManifest(dir, updatedProject, updatedCorpus)

  return {
    ok: true,
    dir,
    workId: project.workId,
    editionId: primaryEdition.editionId,
    namesFile: namesFilename,
    namesSha256,
    namesBytes: namesBuffer.length,
    qualityReportFile: 'quality-report.json',
    backend: { id: backend.id, label: backend.label, provider: backend.provider, model },
    counts: extracted.namesPack.counts,
    quality: extracted.qualityReport,
    stats: extracted.stats,
  }
}

/**
 * 4. `minnex-study pack verify <dir> [--strict-public]`
 */
export async function verifyPackWorkspace(rawDir, { strictPublic = false, referenceYear = undefined } = {}) {
  const dir = resolve(String(rawDir ?? '.'))
  const errors = []
  const warnings = []
  const checks = []

  const addError = (path, code, message, hint = '') => {
    errors.push({ path, code, message, ...(hint ? { hint } : {}) })
  }
  const addWarning = (path, code, message, hint = '') => {
    warnings.push({ path, code, message, ...(hint ? { hint } : {}) })
  }

  let project = null
  try {
    project = await readJsonFile(join(dir, 'pack-project.json'), 'pack-project.json')
  } catch (error) {
    addWarning('pack-project.json', 'project_metadata_missing', error.message)
  }

  let corpus = null
  try {
    corpus = await readJsonFile(join(dir, 'corpus.json'), 'corpus.json')
  } catch (error) {
    addError('corpus.json', 'missing_corpus', error.message)
    return { ok: false, valid: false, strictPublic, trustTier: strictPublic ? 'official' : 'local', checks, errors, warnings }
  }

  const effectiveTier = strictPublic ? 'official' : (project?.trustTier ?? corpus.trustTier ?? 'local')

  // 1. Validate corpus.json through canonical contract oracle
  const corpusResult = validateStudyArtifact({
    format: STUDY_CORPUS_FORMAT,
    data: corpus,
    trustTier: effectiveTier,
  })
  checks.push({ artifact: 'corpus.json', format: STUDY_CORPUS_FORMAT, valid: corpusResult.valid, errors: corpusResult.errors.length, warnings: corpusResult.warnings.length })
  for (const err of corpusResult.errors) addError(`corpus.json:${err.path}`, err.code, err.message, err.hint)
  for (const warn of corpusResult.warnings) addWarning(`corpus.json:${warn.path}`, warn.code, warn.message, warn.hint)

  // 2. Validate minnex.pack.json + check exact byte sizes and SHA-256 checksums on disk
  let packDoc = null
  try {
    packDoc = await readJsonFile(join(dir, MANIFEST_FILE), MANIFEST_FILE)
  } catch (error) {
    addError(MANIFEST_FILE, 'missing_pack_manifest', error.message, 'Run `minnex-study pack ingest <dir>` to generate minnex.pack.json.')
  }

  if (packDoc) {
    const packResult = validateStudyArtifact({
      format: PACK_FORMAT,
      data: packDoc,
      trustTier: effectiveTier,
    })
    checks.push({ artifact: MANIFEST_FILE, format: PACK_FORMAT, valid: packResult.valid, errors: packResult.errors.length, warnings: packResult.warnings.length })
    for (const err of packResult.errors) addError(`${MANIFEST_FILE}:${err.path}`, err.code, err.message, err.hint)
    for (const warn of packResult.warnings) addWarning(`${MANIFEST_FILE}:${warn.path}`, warn.code, warn.message, warn.hint)

    const dirReal = await realpath(dir)
    for (const file of packDoc.files ?? []) {
      if (!isSafePackFilePath(file.path)) {
        addError(`${MANIFEST_FILE}:files`, 'unsafe_file_path', `Unsafe relative file path "${file.path}".`)
        continue
      }
      const targetPath = resolve(dirReal, ...file.path.split('/'))
      if (!targetPath.startsWith(`${dirReal}${sep}`)) {
        addError(`${MANIFEST_FILE}:files`, 'path_escape', `File "${file.path}" escapes workspace directory.`)
        continue
      }
      try {
        const st = await lstat(targetPath)
        if (!st.isFile() || st.isSymbolicLink()) {
          addError(file.path, 'not_regular_file', `"${file.path}" is not a regular file.`)
          continue
        }
        const bytes = await readFile(targetPath)
        const digest = sha256Buffer(bytes)
        if (bytes.length !== file.bytes) {
          addError(file.path, 'byte_size_mismatch', `"${file.path}" has ${bytes.length} bytes on disk, expected ${file.bytes}.`)
        }
        if (file.sha256 && digest !== file.sha256) {
          addError(file.path, 'sha256_mismatch', `"${file.path}" SHA-256 mismatch (${digest} !== ${file.sha256}).`)
        }
      } catch {
        addError(file.path, 'missing_pack_file', `Declared pack file "${file.path}" does not exist on disk.`)
      }
    }
  }

  // 3. Validate <workId>.names.json (if declared or present)
  const declaredNamesPath = typeof corpus.namesAsset === 'string'
    ? corpus.namesAsset
    : corpus.namesAsset?.path
  const candidateNamesPath = declaredNamesPath || `${corpus.workId}.names.json`
  const hasNamesFile = Boolean(candidateNamesPath && await fileExists(join(dir, ...candidateNamesPath.split('/'))))
  let namesDoc = null

  if (hasNamesFile) {
    try {
      const namesBytes = await readFile(join(dir, ...candidateNamesPath.split('/')))
      const actualSha = sha256Buffer(namesBytes)
      namesDoc = JSON.parse(namesBytes.toString('utf8'))
      const namesResult = validateStudyArtifact({
        format: WORK_NAMES_V4_FORMAT,
        data: namesDoc,
        trustTier: effectiveTier,
      })
      checks.push({ artifact: candidateNamesPath, format: namesDoc.format ?? WORK_NAMES_V4_FORMAT, valid: namesResult.valid, errors: namesResult.errors.length, warnings: namesResult.warnings.length })
      for (const err of namesResult.errors) addError(`${candidateNamesPath}:${err.path}`, err.code, err.message, err.hint)
      for (const warn of namesResult.warnings) addWarning(`${candidateNamesPath}:${warn.path}`, warn.code, warn.message, warn.hint)

      if (typeof corpus.namesAsset === 'object' && corpus.namesAsset) {
        if (corpus.namesAsset.sha256 && corpus.namesAsset.sha256 !== actualSha) {
          addError('corpus.json:namesAsset.sha256', 'sha256_mismatch', `namesAsset sha256 mismatch (${actualSha} !== ${corpus.namesAsset.sha256}).`)
        }
        if (corpus.namesAsset.bytes && corpus.namesAsset.bytes !== namesBytes.length) {
          addError('corpus.json:namesAsset.bytes', 'byte_size_mismatch', `namesAsset byte count mismatch (${namesBytes.length} !== ${corpus.namesAsset.bytes}).`)
        }
      }
    } catch (error) {
      addError(candidateNamesPath, 'invalid_names_pack', error.message)
    }
  } else if (declaredNamesPath) {
    addError('corpus.json:namesAsset', 'missing_names_pack', `Declared namesAsset "${declaredNamesPath}" was not found.`)
  }

  // 4. Optional quality-report.json
  let qualityReport = null
  if (await fileExists(join(dir, 'quality-report.json'))) {
    try {
      qualityReport = await readJsonFile(join(dir, 'quality-report.json'), 'quality-report.json')
    } catch (error) {
      addError('quality-report.json', 'invalid_quality_report', error.message)
    }
  }

  // 5. Strict public-catalog enforcement (--strict-public)
  if (strictPublic) {
    if (project?.trustTier === 'local' || corpus.trustTier === 'local' || packDoc?.origin === 'local') {
      addError('trustTier', 'local_pack_not_public', 'Local personal packs cannot pass --strict-public verification.', 'Initialize a public-domain pack without --local.')
    }
    const license = corpus.license ?? packDoc?.license ?? project?.license
    if (!license || license.spdx === USER_PERSONAL_SPDX) {
      addError('license.spdx', 'license_personal_not_allowed', 'LicenseRef-User-Personal is forbidden in official public packs.')
    } else if (hasNcOrNdTerms(license)) {
      addError('license.spdx', 'license_nc_nd_forbidden', 'NC and ND licenses are forbidden in official public packs.')
    }

    const sourceUrl = project?.sourceUrl
    const sourceSha256 = project?.sourceSha256
    const sourceBytes = project?.sourceBytes
    if (!inspectHttpsUrl(sourceUrl).valid) {
      addError('sourceUrl', 'upstream_url_required', 'Official packs must pin a valid public https:// upstream sourceUrl.')
    }
    if (!sourceSha256 || !SHA256_RE.test(sourceSha256)) {
      addError('sourceSha256', 'upstream_sha256_required', 'Official packs must pin a 64-character SHA-256 digest of the upstream source.')
    }
    if (!Number.isInteger(sourceBytes) || sourceBytes <= 0) {
      addError('sourceBytes', 'upstream_bytes_required', 'Official packs must record positive upstream sourceBytes.')
    }

    if (project?.authorDied || project?.translator || project?.translatorDied) {
      const intake = await evaluateCorpusIntake({
        workTitle: project.title,
        upstreamUrl: project.sourceUrl || '',
        authorName: project.author || '',
        authorRights: project.authorDied || license?.spdx || '',
        editionKind: project.translator || project.translatorDied ? 'Translation' : 'Original language text',
        translatorName: project.translator || '',
        translatorRights: project.translatorDied || '',
        sourceLicense: license?.spdx || '',
        rightsProofUrl: project.rightsProofUrl || project.sourceUrl || '',
        attestations: { checkedCount: 4, totalCount: 4, allChecked: true, items: [] },
      }, {
        ...(Number.isInteger(referenceYear) ? { referenceYear } : {}),
      })
      if (intake.checks.author.status !== 'ok') {
        addError('license.author', intake.checks.author.code, intake.checks.author.message)
      }
      if (intake.checks.translator.status !== 'ok') {
        addError('license.translator', intake.checks.translator.code, intake.checks.translator.message)
      }
    }

    if (!namesDoc) {
      addError('namesAsset', 'names_pack_required', 'Official public submissions require an extracted <workId>.names.json pack.', 'Run `minnex-study pack extract <dir>` first.')
    } else {
      const cov = namesDoc.quality?.coverage
      const corr = namesDoc.quality?.correctness
      if (typeof cov !== 'number' || cov < NAME_PACK_THRESHOLDS.coverage) {
        addError('quality.coverage', 'quality_threshold_failed', `Coverage (${cov ?? 'missing'}) is below the official threshold of ${NAME_PACK_THRESHOLDS.coverage}.`)
      }
      if (typeof corr !== 'number' || corr < NAME_PACK_THRESHOLDS.correctness) {
        addError('quality.correctness', 'quality_threshold_failed', `Correctness (${corr ?? 'missing'}) is below the official threshold of ${NAME_PACK_THRESHOLDS.correctness}.`)
      }
    }

    if (qualityReport) {
      if (typeof qualityReport.coverage !== 'number' || qualityReport.coverage < NAME_PACK_THRESHOLDS.coverage) {
        addError('quality-report.json:coverage', 'quality_threshold_failed', `quality-report.json coverage (${qualityReport.coverage ?? 'missing'}) is below ${NAME_PACK_THRESHOLDS.coverage}.`)
      }
      if (typeof qualityReport.correctness !== 'number' || qualityReport.correctness < NAME_PACK_THRESHOLDS.correctness) {
        addError('quality-report.json:correctness', 'quality_threshold_failed', `quality-report.json correctness (${qualityReport.correctness ?? 'missing'}) is below ${NAME_PACK_THRESHOLDS.correctness}.`)
      }
    }
  }

  return {
    ok: errors.length === 0,
    valid: errors.length === 0,
    strictPublic,
    trustTier: effectiveTier,
    dir,
    workId: corpus.workId,
    checks,
    errors,
    warnings,
    stats: {
      counts: namesDoc?.counts ?? null,
      quality: namesDoc?.quality ?? qualityReport ?? null,
      filesChecked: packDoc?.files?.length ?? 0,
    },
  }
}

/**
 * 5. `minnex-study pack preview <dir> [--study-home <dir>]`
 * Stages/installs the workspace into `<studyHome>/local-packs/local-<workId>/` so the contributor
 * can inspect chapters, entity highlights, People & places, and Atlas journeys directly in Study.
 */
export async function previewPackWorkspace(rawDir, options = {}) {
  const dir = resolve(String(rawDir ?? '.'))
  const project = await readJsonFile(join(dir, 'pack-project.json'), 'pack-project.json')
  const corpus = await readJsonFile(join(dir, 'corpus.json'), 'corpus.json')
  const primaryEdition = corpus.editions?.[0]
  if (!primaryEdition?.entryAsset) {
    throw new Error('Workspace has no ingested edition yet. Run `minnex-study pack ingest <dir> --input <file>` first.')
  }
  const chaptersPath = join(dir, ...primaryEdition.entryAsset.split('/'))
  const chaptersDoc = await readJsonFile(chaptersPath, primaryEdition.entryAsset)

  const paths = currentStudyPaths()
  const studyHome = options.studyHome ? resolve(String(options.studyHome)) : paths.data
  const appsDir = options.appsDir ? resolve(String(options.appsDir)) : paths.apps
  const localPacksDir = join(studyHome, 'local-packs')
  await mkdir(localPacksDir, { recursive: true })
  const rootReal = await realpath(localPacksDir)

  const baseSlug = slugifyIdentifier(project.workId || corpus.workId, 'preview')
  const packId = baseSlug.startsWith('local-') ? baseSlug.slice(0, 62) : `local-${baseSlug.slice(0, 56)}`
  const editionId = `${packId}-main`
  const targetDir = resolve(rootReal, packId)
  if (!targetDir.startsWith(`${rootReal}${sep}`)) {
    throw new Error('Target local-packs preview folder escapes studyHome/local-packs.')
  }

  const runtimeChapters = {
    ...chaptersDoc,
    format: STUDY_CHAPTERS_FORMAT,
    workId: packId,
    editionId,
  }

  const namesPath = typeof corpus.namesAsset === 'string' ? corpus.namesAsset : corpus.namesAsset?.path
  let runtimeNamesBuffer = null
  if (namesPath && await fileExists(join(dir, ...namesPath.split('/')))) {
    const rawNames = await readJsonFile(join(dir, ...namesPath.split('/')), namesPath)
    runtimeNamesBuffer = Buffer.from(`${JSON.stringify({
      ...rawNames,
      workId: packId,
      editionId,
    }, null, 2)}\n`, 'utf8')
  }

  const totalUnits = (runtimeChapters.books ?? []).reduce((sum, book) => sum + (book.units?.length ?? 0), 0)
  const runtimeCorpus = {
    format: STUDY_CORPUS_FORMAT,
    worldId: corpus.worldId || 'earth',
    workId: packId,
    title: corpus.title,
    ...(project.author ? { author: project.author, authors: [project.author] } : {}),
    language: corpus.language || primaryEdition.language || 'eng',
    languageName: project.languageName || 'English',
    category: VALID_CATEGORIES.has(corpus.category) ? corpus.category : 'other-books',
    summary: corpus.summary || project.summary || `Preview copy of ${corpus.title}.`,
    scope: `${(runtimeChapters.books ?? []).length} chapters, ${totalUnits.toLocaleString('en-US')} paragraphs`,
    ...(project.setting ? { setting: { startYear: project.setting.startYear, endYear: project.setting.endYear } } : {}),
    attribution: `${corpus.title} (local preview copy).`,
    editions: [
      {
        id: editionId,
        label: primaryEdition.label || 'Preview Edition',
        language: primaryEdition.language || corpus.language || 'eng',
        languageName: project.languageName || 'English',
        assetId: 'edition-main',
        file: 'edition-main.json',
        format: STUDY_CHAPTERS_FORMAT,
        spinePaths: (runtimeChapters.books ?? []).map((book) => book.slug),
      },
    ],
    ...(runtimeNamesBuffer ? { namesAsset: 'names.json' } : {}),
  }

  const filesToWrite = [
    { name: 'corpus.json', role: 'corpus', content: Buffer.from(`${JSON.stringify(runtimeCorpus, null, 2)}\n`, 'utf8') },
    { name: 'edition-main.json', role: 'edition-main', content: Buffer.from(`${JSON.stringify(runtimeChapters, null, 2)}\n`, 'utf8') },
    ...(runtimeNamesBuffer ? [{ name: 'names.json', role: 'names', content: runtimeNamesBuffer }] : []),
  ]

  const stagingDir = join(rootReal, `.staging-${packId}-${randomUUID()}`)
  await mkdir(stagingDir, { recursive: true })
  try {
    const manifestFiles = []
    for (const file of filesToWrite) {
      await writeFile(join(stagingDir, file.name), file.content)
      manifestFiles.push({
        name: file.name,
        role: file.role,
        bytes: file.content.length,
        sha256: sha256Buffer(file.content),
      })
    }
    const nowIso = new Date().toISOString()
    const version = `${nowIso.slice(0, 10)}.${Date.now().toString(36)}`
    const manifestDoc = {
      ...packManifest({
        id: packId,
        title: corpus.title,
        kind: 'corpus',
        trustTier: 'local',
        sourceName: 'Local preview',
        sourceUrl: null,
        attribution: runtimeCorpus.attribution,
      }, version, manifestFiles),
      importedAt: nowIso,
    }
    await writeFile(join(stagingDir, MANIFEST_FILE), `${JSON.stringify(manifestDoc, null, 2)}\n`, 'utf8')
    await rm(targetDir, { recursive: true, force: true })
    await rename(stagingDir, targetDir)
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }

  let runningUrl = null
  try {
    const found = await discover('study', { apps: appsDir })
    if (found?.state === 'running' && found.record?.running?.url) {
      runningUrl = `${found.record.running.url}/#/reading?corpus=${encodeURIComponent(packId)}&work=${encodeURIComponent(packId)}&edition=${encodeURIComponent(editionId)}`
    }
  } catch {
    // Study is not currently running.
  }

  return {
    ok: true,
    packId,
    corpusId: packId,
    editionId,
    installDir: targetDir,
    hasNames: Boolean(runtimeNamesBuffer),
    runningUrl,
    firstAddress: `${packId}:prose:${packId}/${runtimeChapters.books?.[0]?.slug ?? 'c1'}`,
  }
}
