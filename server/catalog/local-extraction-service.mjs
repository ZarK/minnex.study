// In-app asynchronous, resumable local name/place/relation extraction service for private
// local books stored in <studyHome>/local-packs/<packId>/.
//
// Discovers local LLM runtimes (Minnex Node, Tensorfold, Ollama, LM Studio, or user-supplied
// loopback/LAN OpenAI-compatible URLs), extracts zero-excerpt `minnex.work-names/4` with live
// per-passage progress and Pause/Cancel support, writes `names.json` atomically into the pack,
// and live-refreshes CatalogRegistry + CorpusService + GraphService + AtlasService + SearchService
// without restarting Study.

import { createHash, randomUUID } from 'node:crypto'
import { access, lstat, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'

import { MANIFEST_FILE } from '@tjalve/minnex-packs'

import { parseStudyChapters, readStudyNamePack } from '../corpus/local-corpus-adapter.mjs'
import { packManifest } from '../resource-packs.mjs'
import {
  discoverLocalLlmBackends,
  isAllowedLocalLlmUrl,
  normalizeOpenAiBaseUrl,
  probeOpenAiEndpoint,
  serializeBackendForClient,
} from '../pack-tools/llm-discovery.mjs'
import { extractWorkNames, lookupOfflineEarthPlace } from '../pack-tools/local-extractor.mjs'
import { CatalogError, isSafePackFilePath } from './catalog-registry.mjs'

const PACK_ID_RE = /^[a-z0-9][a-z0-9-]{1,62}$/u
const CACHE_FILENAME = '.extract-cache.jsonl'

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
  const temp = `${filePath}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, buffer)
    await rename(temp, filePath)
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }
}

function emptyCounts() {
  return { people: 0, places: 0, events: 0, groups: 0 }
}

function publicJobSnapshot(job) {
  return {
    packId: job.packId,
    status: job.status,
    phase: job.phase,
    completedPassages: job.completedPassages,
    totalPassages: job.totalPassages,
    foundPeople: job.foundPeople,
    foundPlaces: job.foundPlaces,
    foundEvents: job.foundEvents,
    foundGroups: job.foundGroups,
    foundRelations: job.foundRelations,
    etaSeconds: job.etaSeconds,
    model: job.model,
    backendLabel: job.backendLabel,
    startedAt: job.startedAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
    hasNames: job.hasNames,
    namesCounts: job.namesCounts,
    canResume: job.canResume,
    error: job.error,
    corpusId: job.corpusId,
    workId: job.workId,
    editionId: job.editionId,
    firstAddress: job.firstAddress,
  }
}

export class LocalExtractionService {
  constructor({
    appsDir = null,
    localPacksDir,
    catalogRegistry,
    corpusService = null,
    graphService = null,
    atlasService = null,
    worldAtlasService = null,
    searchService = null,
    markResourceCachesDirty = null,
    env = process.env,
    fetchImpl = fetch,
  }) {
    if (!localPacksDir) throw new Error('LocalExtractionService requires localPacksDir.')
    if (!catalogRegistry) throw new Error('LocalExtractionService requires catalogRegistry.')
    this.appsDir = appsDir
    this.localPacksDir = localPacksDir
    this.catalogRegistry = catalogRegistry
    this.corpusService = corpusService
    this.graphService = graphService
    this.atlasService = atlasService
    this.worldAtlasService = worldAtlasService
    this.searchService = searchService
    this.markResourceCachesDirty = markResourceCachesDirty
    this.env = env
    this.fetchImpl = fetchImpl
    this.jobs = new Map()
  }

  /** Lists auto-discovered local LLM backends (Minnex Node, Tensorfold, Ollama, LM Studio, or optional custom local URL). */
  async listBackends({ customUrl = null } = {}) {
    if (customUrl !== null && customUrl !== '') {
      if (!isAllowedLocalLlmUrl(customUrl, { allowRemote: false })) {
        throw new CatalogError(
          'invalid-llm-url',
          'Enter a local loopback or LAN OpenAI-compatible URL (for example http://127.0.0.1:11434/v1). Public internet endpoints are not allowed for private local books.',
          { status: 400 },
        )
      }
    }
    const discovery = await discoverLocalLlmBackends({
      appsDir: this.appsDir,
      explicitUrl: customUrl || null,
      allowRemoteExplicit: false,
      env: this.env,
      fetchImpl: this.fetchImpl,
    })
    return {
      backends: discovery.backends.map(serializeBackendForClient),
      recommended: serializeBackendForClient(discovery.recommended),
      checkedAt: discovery.checkedAt,
    }
  }

  async #resolveLocalPackDir(packId) {
    if (typeof packId !== 'string' || !PACK_ID_RE.test(packId)) {
      throw new CatalogError('invalid-pack-id', 'Invalid local pack identifier.', { status: 400 })
    }
    const resource = this.catalogRegistry.findResource(packId)
    if (!resource || resource.trustTier !== 'local') {
      throw new CatalogError('not-found', `Local book "${packId}" was not found.`, { status: 404 })
    }
    if (resource.kind !== 'corpus' || !resource.corpusManifest) {
      throw new CatalogError('unsupported-pack', 'People and places extraction is only available for local books.', { status: 400 })
    }
    const rootReal = await realpath(this.localPacksDir)
    const dir = this.catalogRegistry.getLocalPackDirectory(packId) ?? resolve(rootReal, packId)
    const st = await lstat(dir)
    if (!st.isDirectory() || st.isSymbolicLink()) {
      throw new CatalogError('unsafe-path', 'Local book directory is not a managed folder.', { status: 400 })
    }
    const packDir = await realpath(dir)
    if (!packDir.startsWith(`${rootReal}${sep}`)) {
      throw new CatalogError('unsafe-path', 'Local book directory escapes local-packs.', { status: 400 })
    }
    return { resource, packDir }
  }

  /** Returns the current extraction job status (or idle summary) for a local book. */
  async getStatus(packId) {
    const { resource, packDir } = await this.#resolveLocalPackDir(packId)
    const existing = this.jobs.get(packId)
    const hasNames = Boolean(resource.names && resource.names.status !== 'none')
    const namesCounts = hasNames
      ? {
          people: resource.names.people ?? 0,
          places: resource.names.places ?? 0,
          events: resource.names.events ?? 0,
          groups: resource.names.groups ?? 0,
        }
      : null
    const canResume = await fileExists(join(packDir, CACHE_FILENAME))

    if (existing) {
      return publicJobSnapshot({
        ...existing,
        hasNames: existing.status === 'completed' ? true : hasNames,
        namesCounts: existing.namesCounts ?? namesCounts,
        canResume: existing.status === 'paused' ? true : canResume,
      })
    }

    const primaryEdition = resource.corpusManifest?.editions?.[0] ?? null
    const firstSlug = primaryEdition?.spinePaths?.[0] ?? 'c1'
    return {
      packId,
      status: 'idle',
      phase: 'idle',
      completedPassages: 0,
      totalPassages: 0,
      foundPeople: namesCounts?.people ?? 0,
      foundPlaces: namesCounts?.places ?? 0,
      foundEvents: namesCounts?.events ?? 0,
      foundGroups: namesCounts?.groups ?? 0,
      foundRelations: 0,
      etaSeconds: null,
      model: null,
      backendLabel: null,
      startedAt: null,
      updatedAt: null,
      finishedAt: null,
      hasNames,
      namesCounts,
      canResume,
      error: null,
      corpusId: resource.corpusManifest?.workId ?? packId,
      workId: resource.corpusManifest?.workId ?? packId,
      editionId: primaryEdition?.id ?? `${packId}-main`,
      firstAddress: `${packId}:prose:${packId}/${firstSlug}`,
    }
  }

  /** Starts (or resumes) background local extraction for a local book. */
  async startExtraction(packId, {
    url = null,
    model = null,
    backendId = null,
    concurrency = 2,
    resume = true,
  } = {}) {
    const { resource, packDir } = await this.#resolveLocalPackDir(packId)
    const active = this.jobs.get(packId)
    if (active && active.status === 'running') {
      return publicJobSnapshot(active)
    }

    const trimmedUrl = typeof url === 'string' ? url.trim() : ''
    const trimmedModel = typeof model === 'string' ? model.trim() : ''
    let backend = null

    if (trimmedUrl) {
      if (!isAllowedLocalLlmUrl(trimmedUrl, { allowRemote: false })) {
        throw new CatalogError(
          'invalid-llm-url',
          'Only local loopback or LAN OpenAI-compatible endpoints are permitted for private local books.',
          { status: 400 },
        )
      }
      backend = await probeOpenAiEndpoint(trimmedUrl, {
        id: 'custom-local',
        provider: 'openai-compatible',
        label: 'Local AI server',
        fetchImpl: this.fetchImpl,
        allowRemote: false,
      })
      if (!backend && trimmedModel) {
        backend = {
          id: 'custom-local',
          provider: 'openai-compatible',
          label: 'Local AI server',
          transport: 'openai-http',
          url: normalizeOpenAiBaseUrl(trimmedUrl),
          models: [{ id: trimmedModel, label: trimmedModel }],
          defaultModel: trimmedModel,
          available: true,
        }
      }
      if (!backend) {
        throw new CatalogError(
          'llm-unreachable',
          'Could not reach that local AI server. Check that it is running and try again.',
          { status: 503 },
        )
      }
    } else {
      const discovery = await discoverLocalLlmBackends({
        appsDir: this.appsDir,
        env: this.env,
        fetchImpl: this.fetchImpl,
      })
      backend = (backendId ? discovery.backends.find((item) => item.id === backendId) : null)
        ?? discovery.recommended
      if (!backend) {
        throw new CatalogError(
          'llm-unavailable',
          'No local AI model was detected. Start Minnex Node, Ollama, LM Studio, or Tensorfold, or enter a local server URL.',
          { status: 503 },
        )
      }
    }

    const resolvedModel = trimmedModel || backend.defaultModel || backend.models?.[0]?.id
    if (!resolvedModel) {
      throw new CatalogError(
        'llm-model-required',
        `${backend.label} is running, but no model was listed. Enter a model name to continue.`,
        { status: 400 },
      )
    }

    const corpusPath = join(packDir, 'corpus.json')
    const corpusManifest = JSON.parse(await readFile(corpusPath, 'utf8'))
    const primaryEdition = corpusManifest.editions?.[0]
    if (!primaryEdition?.file || !isSafePackFilePath(primaryEdition.file)) {
      throw new CatalogError('invalid-pack', 'Local book is missing its primary chapter file.', { status: 400 })
    }
    const editionPath = resolve(packDir, ...primaryEdition.file.split('/'))
    if (!editionPath.startsWith(`${packDir}${sep}`)) {
      throw new CatalogError('unsafe-path', 'Edition file path escapes local book folder.', { status: 400 })
    }
    const editionBytes = await readFile(editionPath)
    const parsedEdition = parseStudyChapters(editionBytes, {
      workId: corpusManifest.workId,
      editionId: primaryEdition.id,
      title: corpusManifest.title,
      author: corpusManifest.author ?? corpusManifest.authors?.[0] ?? '',
      language: primaryEdition.language ?? corpusManifest.language ?? 'eng',
      setting: corpusManifest.setting ?? null,
    })

    const firstSlug = parsedEdition.books[0]?.slug ?? 'c1'
    const now = new Date().toISOString()
    const controller = new AbortController()
    const job = {
      packId,
      status: 'running',
      phase: 'reading',
      completedPassages: 0,
      totalPassages: 0,
      foundPeople: 0,
      foundPlaces: 0,
      foundEvents: 0,
      foundGroups: 0,
      foundRelations: 0,
      etaSeconds: null,
      model: resolvedModel,
      backendLabel: backend.label,
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
      hasNames: Boolean(resource.names && resource.names.status !== 'none'),
      namesCounts: null,
      canResume: false,
      error: null,
      corpusId: corpusManifest.workId,
      workId: corpusManifest.workId,
      editionId: primaryEdition.id,
      firstAddress: `${corpusManifest.workId}:prose:${corpusManifest.workId}/${firstSlug}`,
      controller,
      pauseRequested: false,
      cancelRequested: false,
      promise: null,
    }
    this.jobs.set(packId, job)

    const cachePath = join(packDir, CACHE_FILENAME)
    if (!resume) {
      await rm(cachePath, { force: true }).catch(() => undefined)
    }

    const resolvePlace = async (label, { matchNames = [], worldId = 'earth' } = {}) => {
      if (worldId === 'earth') {
        const offline = lookupOfflineEarthPlace(label, matchNames)
        if (offline) return offline
        if (typeof this.atlasService?.searchGazetteer === 'function') {
          const hits = await this.atlasService.searchGazetteer(label).catch(() => [])
          const exact = hits.find((hit) => hit?.coordinates && String(hit.label ?? '').toLowerCase() === label.toLowerCase())
          if (exact?.coordinates) {
            return {
              lon: exact.coordinates[0],
              lat: exact.coordinates[1],
              featureId: exact.id ?? `place:${label}`,
              source: 'study-world-atlas',
              spatialRole: 'site',
              approximate: false,
            }
          }
        }
      }
      return null
    }

    const runner = (async () => {
      try {
        const extracted = await extractWorkNames({
          workId: corpusManifest.workId,
          editionId: primaryEdition.id,
          worldId: corpusManifest.worldId ?? 'earth',
          title: corpusManifest.title,
          language: corpusManifest.language ?? primaryEdition.language ?? 'eng',
          setting: corpusManifest.setting ?? null,
          books: parsedEdition.books,
          backend,
          model: resolvedModel,
          concurrency: Math.max(1, Math.min(4, Number(concurrency) || 2)),
          cachePath,
          resume: Boolean(resume),
          signal: controller.signal,
          resolvePlace,
          runQualityCheck: false,
          fetchImpl: this.fetchImpl,
          onProgress: (progress) => {
            job.phase = progress.phase
            job.completedPassages = progress.completedPassages
            job.totalPassages = progress.totalPassages
            job.foundPeople = progress.foundPeople
            job.foundPlaces = progress.foundPlaces
            job.foundEvents = progress.foundEvents
            job.foundGroups = progress.foundGroups
            job.foundRelations = progress.foundRelations
            job.etaSeconds = progress.etaSeconds
            job.updatedAt = new Date().toISOString()
          },
        })

        if (controller.signal.aborted) {
          throw Object.assign(new Error('Extraction aborted.'), { name: 'AbortError' })
        }

        job.phase = 'saving'
        job.updatedAt = new Date().toISOString()

        const namesBuffer = Buffer.from(`${JSON.stringify(extracted.namesPack, null, 2)}\n`, 'utf8')
        // Verify runtime reader accepts the generated names pack before activating.
        const verifiedNames = readStudyNamePack(namesBuffer)

        await this.#commitNamesIntoLocalPack({
          packId,
          packDir,
          corpusManifest,
          namesBuffer,
        })
        await rm(cachePath, { force: true }).catch(() => undefined)

        // Live-refresh Study services so Reading highlights, People & places, and Atlas
        // journeys update immediately without restarting Study.
        await this.catalogRegistry.refreshLocalPacks({ syncCorpora: true })
        this.corpusService?.clearResourceCache?.(packId)
        this.markResourceCachesDirty?.(packId)
        this.searchService?.markEntitiesDirty?.()
        await this.graphService?.prepareResource?.(packId, { batchActive: false }).catch(() => undefined)
        await this.atlasService?.prepareResource?.(packId).catch(() => undefined)

        job.status = 'completed'
        job.phase = 'done'
        job.hasNames = true
        job.namesCounts = verifiedNames.counts ?? extracted.namesPack.counts ?? emptyCounts()
        job.foundPeople = job.namesCounts.people
        job.foundPlaces = job.namesCounts.places
        job.foundEvents = job.namesCounts.events
        job.foundGroups = job.namesCounts.groups
        job.foundRelations = extracted.namesPack.relations?.length ?? 0
        job.etaSeconds = 0
        job.canResume = false
        job.finishedAt = new Date().toISOString()
        job.updatedAt = job.finishedAt
      } catch (error) {
        const nowDone = new Date().toISOString()
        if (job.pauseRequested) {
          job.status = 'paused'
          job.phase = 'paused'
          job.canResume = true
          job.etaSeconds = null
          job.error = null
          job.updatedAt = nowDone
        } else if (job.cancelRequested || error?.name === 'AbortError') {
          job.status = 'cancelled'
          job.phase = 'cancelled'
          job.canResume = false
          job.etaSeconds = null
          job.error = null
          job.finishedAt = nowDone
          job.updatedAt = nowDone
          await rm(cachePath, { force: true }).catch(() => undefined)
        } else {
          job.status = 'error'
          job.phase = 'error'
          job.canResume = await fileExists(cachePath)
          job.etaSeconds = null
          job.error = error instanceof Error ? error.message : String(error)
          job.finishedAt = nowDone
          job.updatedAt = nowDone
        }
      }
    })()

    job.promise = runner
    return publicJobSnapshot(job)
  }

  /** Pauses (keeping per-passage cache) or stops/cancels an in-progress extraction job. */
  async cancelExtraction(packId, { pause = false } = {}) {
    const { packDir } = await this.#resolveLocalPackDir(packId)
    const job = this.jobs.get(packId)
    if (!job) {
      if (!pause) await rm(join(packDir, CACHE_FILENAME), { force: true }).catch(() => undefined)
      return this.getStatus(packId)
    }

    if (job.status === 'running') {
      job.pauseRequested = Boolean(pause)
      job.cancelRequested = !pause
      job.controller.abort()
      await Promise.race([
        job.promise?.catch(() => undefined) ?? Promise.resolve(),
        new Promise((resolveWait) => setTimeout(resolveWait, 2_000)),
      ])
    } else if (job.status === 'paused' && !pause) {
      job.status = 'cancelled'
      job.phase = 'cancelled'
      job.canResume = false
      job.finishedAt = new Date().toISOString()
      job.updatedAt = job.finishedAt
      await rm(join(packDir, CACHE_FILENAME), { force: true }).catch(() => undefined)
    }

    return publicJobSnapshot(job)
  }

  async #commitNamesIntoLocalPack({ packId, packDir, corpusManifest, namesBuffer }) {
    const existingPackDoc = JSON.parse(await readFile(join(packDir, MANIFEST_FILE), 'utf8'))
    const updatedCorpus = {
      ...corpusManifest,
      namesAsset: 'names.json',
    }
    const corpusBuffer = Buffer.from(`${JSON.stringify(updatedCorpus, null, 2)}\n`, 'utf8')

    await atomicWriteBuffer(join(packDir, 'names.json'), namesBuffer)
    await atomicWriteBuffer(join(packDir, 'corpus.json'), corpusBuffer)

    const manifestFiles = []
    const seen = new Set()
    const recordFile = (name, role, buffer) => {
      if (seen.has(name)) return
      seen.add(name)
      manifestFiles.push({
        name,
        role,
        bytes: buffer.length,
        sha256: sha256Buffer(buffer),
      })
    }

    recordFile('corpus.json', 'corpus', corpusBuffer)
    for (const file of existingPackDoc.files ?? []) {
      if (file.path === 'corpus.json' || file.path === 'names.json') continue
      if (!isSafePackFilePath(file.path)) continue
      const existingBytes = await readFile(join(packDir, ...file.path.split('/')))
      recordFile(file.path, file.role, existingBytes)
    }
    recordFile('names.json', 'names', namesBuffer)

    const nowIso = new Date().toISOString()
    // Bump local pack version so every sourceVersion-keyed cache (CorpusService, GraphService,
    // AtlasService) immediately invalidates and picks up names.json without restart.
    const nextVersion = `${nowIso.slice(0, 10)}.${Date.now().toString(36)}`
    const updatedPackDoc = {
      ...packManifest({
        id: packId,
        title: updatedCorpus.title,
        kind: 'corpus',
        trustTier: 'local',
        sourceName: existingPackDoc.source?.publisher ?? 'Local library',
        sourceUrl: null,
        attribution: existingPackDoc.license?.attribution ?? updatedCorpus.attribution,
      }, nextVersion, manifestFiles),
      importedAt: existingPackDoc.importedAt ?? nowIso,
      extractedAt: nowIso,
    }
    await atomicWriteBuffer(
      join(packDir, MANIFEST_FILE),
      Buffer.from(`${JSON.stringify(updatedPackDoc, null, 2)}\n`, 'utf8'),
    )
  }
}
