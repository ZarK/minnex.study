import { constants as fileConstants, createReadStream, readFileSync } from 'node:fs'
import { randomBytes, randomUUID } from 'node:crypto'
import { access, chmod, lstat, mkdir, open, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { packStoreFolder } from '@tjalve/minnex-packs'
import { AppLockedError, DataFolderError, acquireAppLock, folderSize, locationWarnings } from '@tjalve/minnex-storage'
import {
  APP_RECORD_FORMAT,
  AuthCodes,
  FileStore,
  MAX_JSON_BYTES,
  ORIGIN_HEADER,
  SurfaceError,
  checkRequest,
  errorBody,
  forwardedOrigin,
  handleApiV1,
  markStopped,
  routeKind,
  writeAppRecord,
  writeTokenFile,
} from '@tjalve/minnex-surfaces'

import { CatalogRegistry } from './catalog/catalog-registry.mjs'
import { MAX_LOCAL_IMPORT_BYTES } from './catalog/local-book-importer.mjs'
import { LocalPacksService } from './catalog/local-packs-service.mjs'
import { LocalExtractionService } from './catalog/local-extraction-service.mjs'
import { handleLocalExtractionRoutes } from './catalog/local-extraction-routes.mjs'
import {
  COMPRESSION_MIN_BYTES,
  HOST_ADMIN_FORBIDDEN,
  PAGE_COOKIE,
  STUDY_GATEWAY_PREFIX,
  appendVaryHeader,
  applyLocalSecurityHeaders,
  authorizeStudyBoundaryRequest,
  extractRawSubPath,
  hasPageCookie,
  injectBasePathHtml,
  isCompressibleContentType,
  isHostAdminMutation,
  resolveGatewayContext,
  sendBufferedResponse,
  stripPrefixPath,
  validateBrowserCheckBody,
  validateLibraryBody,
  validateLocalRequest,
  validateMutationBody,
  validateOfferFolderBody,
} from './request-boundary.mjs'
import { NodeNetworkService } from './node-network-service.mjs'
import { InstalledAppsService } from './installed-apps-service.mjs'
import { ResourceStore, verifyOpenedManagedFile } from './resource-store.mjs'
import { CorpusService } from './corpus/corpus-service.mjs'
import { LibraryStore } from './library-store.mjs'
import { SearchService } from './search/search-service.mjs'
import { AtlasService } from './atlas/atlas-service.mjs'
import { createEntityJourneyService } from './atlas/entity-journey.mjs'
import { BackgroundMapService, TERRAIN_RELIEF_RESOURCE_IDS, streamBackgroundMapTile } from './atlas/background-map-service.mjs'
import {
  OHM_OFFLINE_ATTRIBUTION,
  OHM_OFFLINE_RESOURCE_IDS,
  OhmTilesService,
  parseOhmTileCoordinate,
  writeOhmTileResponse,
} from './atlas/ohm-tiles-service.mjs'
import { WORLD_ATLAS_RESOURCE_IDS, WorldAtlasService } from './atlas/world/world-atlas-service.mjs'
import { WORLD_MAP_ART_RESOURCE_ID, WorldMapArtService } from './atlas/world/world-map-art-service.mjs'
import { WORLD_SETTLEMENT_ART_RESOURCE_ID } from './atlas/world/world-settlement-art-schema.mjs'
import { WorldSettlementArtService } from './atlas/world/world-settlement-art-service.mjs'
import { GraphService } from './graph/graph-service.mjs'
import { useWorkGraphFolder } from './graph/generated-work-graph.mjs'
import { HISTORICAL_LITERATURE_CORPUS_ID } from './corpus/historical-literature-works.mjs'
import { parseAnchorRefs, resolveReferenceAnchors } from './graph/reference-anchors.mjs'
import { DELIVERABLE_VIEWS, materializeQueryEntries, normalizeListQuery, snapshotEntriesFromReferences, withListProjection } from './library/list-projection.mjs'
import { KnowledgePreviewService } from './knowledge-preview-service.mjs'
import { WikipediaPreviewService } from './wikipedia-preview-service.mjs'
import { NotesStore } from './notes/notes-store.mjs'
import { LinkResolver } from './notes/link-resolver.mjs'
import { handleNotebookApi } from './notes/notebook-api.mjs'
import { loadCatalogUpdate, refreshCatalogUpdate } from './catalog-updates.mjs'
import { scheduleUpdateCheck } from './resource-update-check.mjs'
import { LineageService } from './lineage/lineage-service.mjs'
import { migrateLegacyLibrary } from './notes/legacy-migration.mjs'
import { migrateWorkAddresses } from './notes/work-address-migration.mjs'
import { PreferencesStore } from './preferences-store.mjs'
import { createStudyLogger, describeProxyEnv } from './study-logger.mjs'
import { currentStudyPaths, effectiveStorageEnv, openStudyFolders, retiredVariableWarnings, STUDY_APP_ID } from './study-paths.mjs'
import { createStudyRegistry } from './surfaces/capabilities.mjs'
import { createStudyBackend } from './surfaces/study-backend.mjs'
import { studyMcpCommand } from './surfaces/mcp-command.mjs'
import { ALLOW_HEADER, assertCapabilityAllowed, parsePermissionGroups } from './surfaces/permission-groups.mjs'
import { CustomWorldService } from './atlas/custom-world-service.mjs'
import { handleCustomWorldRoutes } from './atlas/custom-world-routes.mjs'
import { isShowcaseResourceId, syncInstalledShowcaseCorpora } from './showcases/showcase-installer.mjs'
import { handleShowcaseRoutes } from './showcases/showcase-routes.mjs'
import { AppUpdatesService, recordRolledBackVersion } from './app-updates-service.mjs'
import {
  deleteStudyMigrationBackups,
  prepareStudyStorageOnBoot,
  summarizeStudyMigrationBackups,
  updateStudyStorageLocations,
} from './storage-migration.mjs'

const repositoryRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const PACKAGE = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const developmentMode = process.argv.includes('--dev')
// --call: a server that minnex-study starts for one call while the app is closed. It does not start downloads,
// because it stops when the call is answered.
const forOneCall = process.argv.includes('--call')
// The OS chooses the port (contracts/surfaces.md). PORT is only for development and tests.
let port = Number(process.env.PORT || 0)

for (const warning of retiredVariableWarnings()) process.stderr.write(`${warning}\n`)
const storageEnv = effectiveStorageEnv()
const paths = currentStudyPaths()
const packStoreRoot = packStoreFolder({ env: storageEnv }).path
let appLock
try {
  await openStudyFolders(paths)
  // One Study per data folder. The lock is in the state folder, never in the data folder.
  appLock = await acquireAppLock({ app: STUDY_APP_ID, data: paths.data, state: paths.state })
} catch (error) {
  if (error instanceof DataFolderError || error instanceof AppLockedError) {
    process.stderr.write(`${error.message}\n`)
    process.exit(error instanceof AppLockedError ? 3 : 1)
  }
  throw error
}
for (const warning of await locationWarnings(paths, { platform: process.platform, env: storageEnv, home: homedir() }).catch(() => [])) {
  process.stderr.write(`${warning.text}\n`)
}

// The cookie of Study's own pages (minnex_study_token, contracts/surfaces.md). Only the desktop shell (by message,
// before it loads the window) and /auth?code= hand it out; every UI route answers 401 without it.
const pageToken = randomBytes(32).toString('base64url')
// The token of this launch for /api/v1 (Authorization: Bearer), only in the token file.
const apiToken = randomBytes(32).toString('base64url')
const apiFiles = new FileStore()
const authCodes = new AuthCodes()
// A catalog update from an earlier run applies before anything reads the catalog.
const catalogUpdateFile = join(paths.cache, 'study-catalog.json')
const catalogRevision = await loadCatalogUpdate(catalogUpdateFile)
const catalogRegistry = new CatalogRegistry({
  studyHome: paths.data,
  localPacksDir: paths.localPacks,
  catalogSourcesPath: paths.catalogSources,
  licenseAcceptancesPath: paths.licenseAcceptances,
})
await catalogRegistry.initialize()
const studyLogger = createStudyLogger({ logFile: paths.studyLogFile, mirrorErrorsToStderr: true })
studyLogger.info('server', 'starting', {
  version: PACKAGE.version,
  platform: process.platform,
  arch: process.arch,
  node: process.version,
  dataDir: paths.data,
  cacheDir: paths.cache,
  packStoreRoot,
  reviewedSourceRoot: repositoryRoot,
  proxy: describeProxyEnv(process.env),
})
const store = new ResourceStore(paths.resources, { catalogRegistry, reviewedSourceRoot: repositoryRoot, packStoreRoot, logger: studyLogger })
await store.initialize({ deferInstalledValidation: true, deferLifecycleProcessing: true })
await syncInstalledShowcaseCorpora(store, catalogRegistry)
// graphService is constructed before corpusService so its already-parsed graph data can be
// wired into CorpusService as constructor-injected lookups (issue #19: entity-linked reading) --
// corpus-service.mjs deliberately never imports a graph module directly, so this composition is
// the only place the two are connected. Which corpora exist, and which lookup each corpus's
// decoration hook reads, is declared in server/corpus/corpus-registry.mjs; this line stays
// corpus-neutral.
const graphService = new GraphService(store, {
  crossBookPeoplePath: process.env.MINNEX_STUDY_CROSS_BOOK_PEOPLE || join(repositoryRoot, 'reviewed-sources', 'cross-book-people.json'),
})
// A long book's graph is kept in the app's index folder, so the next start does not read the book again.
useWorkGraphFolder(join(paths.indexes, 'work-graphs'))
const corpusService = new CorpusService(store, graphService.corpusReadingLookups())
// Run pre-migration crash recovery and guarded snapshot hook BEFORE opening user stores.
const storageBoot = await prepareStudyStorageOnBoot({
  paths,
  repositoryRoot,
  version: PACKAGE.version,
  logger: studyLogger,
  onRolledBack: async (rollback) => {
    if (rollback?.toVersion) {
      recordRolledBackVersion(paths.state, rollback.toVersion, {
        fromVersion: rollback.fromVersion,
        reason: rollback.reason,
      })
    }
  },
  migrate: async () => {
    await migrateWorkAddresses(paths)
  },
})

// Saved references move to the Work contract before any store reads them.
await migrateWorkAddresses(paths)
const libraryStore = new LibraryStore(paths.library)
await libraryStore.initialize()
const notesStore = new NotesStore(libraryStore, corpusService)
await notesStore.initialize()
// Earlier reading notes, Study Lists, and interpretations become Notes before anything reads
// them. A failed migration leaves the old library untouched and is retried next start.
const legacyMigration = await migrateLegacyLibrary({ libraryStore, notesStore }).catch((error) => ({
  status: 'failed',
  migrated: 0,
  unresolved: 0,
  summaryNoteId: null,
  message: error instanceof Error ? error.message : String(error),
}))
const lineageService = new LineageService(store, graphService)
const linkResolver = new LinkResolver(notesStore, corpusService, graphService)
const atlasService = new AtlasService(store)
const preferencesStore = new PreferencesStore(paths.preferences)
const appUpdatesService = new AppUpdatesService({
  stateDir: paths.state,
  currentVersion: PACKAGE.version,
  getOfflineOnly: async () => (await readNetworkPreferences()).offlineOnly,
  initialRollback: storageBoot.rollback,
})
void readNetworkPreferences()
  .then(({ offlineOnly }) => appUpdatesService.notifyOfflineOnly(offlineOnly))
  .catch(() => undefined)

function readBooleanPreference(values, key, defaultValue) {
  const raw = values?.[key]
  if (raw === 'true' || raw === true) return true
  if (raw === 'false' || raw === false) return false
  return defaultValue
}

async function readNetworkPreferences() {
  const values = await preferencesStore.read()
  const offlineOnly = readBooleanPreference(values, 'offlineOnly', false)
  return {
    offlineOnly,
    onlinePreviews: !offlineOnly && readBooleanPreference(values, 'onlinePreviews', true),
    onlineMapTiles: !offlineOnly && readBooleanPreference(values, 'onlineMapTiles', true),
  }
}

function onlineMapDisabledMessage(offlineOnly) {
  return offlineOnly
    ? 'Offline-only mode is enabled in Settings.'
    : 'Online map layers are disabled in Settings.'
}

// MINNEX_STUDY_TILE_CACHE_LIMIT_BYTES lowers the 2 GB tile budget, for a check of the budget in a scratch install.
const rawTileCacheLimit = process.env.MINNEX_STUDY_TILE_CACHE_LIMIT_BYTES ?? process.env.MEMEX_STUDY_TILE_CACHE_LIMIT_BYTES ?? ''
const tileCacheLimit = /^[1-9][0-9]{0,12}$/u.test(rawTileCacheLimit) ? Number(rawTileCacheLimit) : undefined
const backgroundMapService = new BackgroundMapService(
  { tiles: paths.tiles, areas: paths.mapAreas },
  {
    tileCacheLimitBytes: tileCacheLimit,
    resourceStore: store,
    getNetworkPreferences: readNetworkPreferences,
    fetchImplementation: async (input, init) => {
      const { offlineOnly, onlineMapTiles } = await readNetworkPreferences()
      if (offlineOnly || !onlineMapTiles) {
        const error = new Error(onlineMapDisabledMessage(offlineOnly))
        error.code = 'offline-mode'
        throw error
      }
      return fetch(input, init)
    },
  },
)
await backgroundMapService.initialize()
const worldAtlasService = new WorldAtlasService(store, paths.indexes, { atlasService })
lineageService.setWorldAtlasService(worldAtlasService)
const entityJourneyService = createEntityJourneyService({
  graphService,
  atlasService,
  corpusService,
  lineageService,
  resourceStore: store,
  worldAtlasService,
  bibleRelationsPath: process.env.MINNEX_STUDY_BIBLE_RELATIONS || join(repositoryRoot, 'reviewed-sources', 'bible-relations.json'),
})
// Search also finds the realms, countries, cities and landmarks of the installed world map.
const searchService = new SearchService(corpusService, libraryStore, notesStore, graphService, { mapNames: worldAtlasService })
const worldMapArtService = new WorldMapArtService(store)
// The city and settlement art pack: the illustration on a city's card (chosen with the world
// map's own record of the city in the year) and the engraved map's decorations.
const worldSettlementArtService = new WorldSettlementArtService(store, { worldAtlas: worldAtlasService })
const ohmTilesService = new OhmTilesService(store)
const wikipediaPreviewService = new WikipediaPreviewService()
const knowledgePreviewService = new KnowledgePreviewService({ atlasService })
function markResourceCachesDirty(resourceId) {
  graphService.markResourceDirty(resourceId)
  atlasService.markResourceDirty(resourceId)
  entityJourneyService.markResourceDirty(resourceId)
  worldAtlasService.markResourceDirty(resourceId)
  if (WORLD_ATLAS_RESOURCE_IDS.has(resourceId)) searchService.markMapDirty()
  worldMapArtService.markResourceDirty(resourceId)
  worldSettlementArtService.markResourceDirty(resourceId)
  backgroundMapService.markResourceDirty(resourceId)
  ohmTilesService.markResourceDirty(resourceId)
}

function yieldToEventLoop() {
  return new Promise((resolve) => setImmediate(resolve))
}

let deferredCorpusRefreshTimer = null
function scheduleDeferredCorpusRefresh() {
  if (deferredCorpusRefreshTimer) clearTimeout(deferredCorpusRefreshTimer)
  deferredCorpusRefreshTimer = setTimeout(() => {
    deferredCorpusRefreshTimer = null
    if (store.hasOtherActiveAcquisitions()) {
      scheduleDeferredCorpusRefresh()
      return
    }
    searchService.refreshInstalledCorpora().catch(() => undefined)
  }, 150)
  deferredCorpusRefreshTimer.unref?.()
}

store.setLifecycleHandler(async ({ action, resource }) => {
  markResourceCachesDirty(resource.id)
  if (resource.kind === 'corpus' || resource.kind === 'evidence' || resource.id === 'lineage') {
    searchService.markEntitiesDirty()
  }
  const batchActive = store.hasOtherActiveAcquisitions(resource.id)
  // These builders can stream the same large installed authority archives. Run them in order so
  // a family laptop never holds two decompressed copies merely to finish one resource. The
  // resource remains visibly in its durable preparation phase until all three are complete.
  await graphService.prepareResource(resource.id, { batchActive })
  await yieldToEventLoop()
  await atlasService.prepareResource(resource.id)
  await yieldToEventLoop()
  if (action === 'install' && WORLD_ATLAS_RESOURCE_IDS.has(resource.id)) {
    void worldAtlasService.warmIndexIfReady({ excludeResourceId: resource.id }).catch(() => undefined)
  }
  if (resource.kind === 'corpus') {
    if (batchActive) {
      // Another book in the same batch is still queued or running: coalesce into one
      // background refresh once the batch settles instead of rebuilding search per book.
      searchService.markCorpusDirty()
      scheduleDeferredCorpusRefresh()
    } else {
      if (deferredCorpusRefreshTimer) {
        clearTimeout(deferredCorpusRefreshTimer)
        deferredCorpusRefreshTimer = null
      }
      await searchService.refreshInstalledCorpora()
    }
  }
})
// The engraved map keeps its installed pack open between tile requests; it lets go before a
// removal deletes the files.
store.setReleaseHandler(async ({ resource }) => {
  if (resource.id === WORLD_MAP_ART_RESOURCE_ID) await worldMapArtService.markResourcesDirty()
  if (resource.id === WORLD_SETTLEMENT_ART_RESOURCE_ID) await worldSettlementArtService.markResourcesDirty()
  if (TERRAIN_RELIEF_RESOURCE_IDS.has(resource.id)) await backgroundMapService.markResourceDirty(resource.id)
  if (OHM_OFFLINE_RESOURCE_IDS.has(resource.id)) await ohmTilesService.markResourceDirty(resource.id)
})
const localPacksService = new LocalPacksService({
  localPacksDir: paths.localPacks,
  catalogRegistry,
  onPackActivated: async (resource) => {
    markResourceCachesDirty(resource.id)
    if (resource.kind === 'corpus' || resource.names) {
      searchService.markEntitiesDirty()
    }
    await graphService.prepareResource(resource.id, { batchActive: false }).catch(() => undefined)
    await atlasService.prepareResource(resource.id).catch(() => undefined)
    if (resource.kind === 'corpus') {
      await searchService.refreshInstalledCorpora().catch(() => undefined)
    }
  },
  onPackRemoved: async (resource) => {
    corpusService.clearResourceCache(resource.id)
    markResourceCachesDirty(resource.id)
    searchService.markEntitiesDirty()
    if (resource.kind === 'corpus') {
      await searchService.refreshInstalledCorpora().catch(() => undefined)
    }
  },
})
store.setLocalRemoveHandler((resourceId) => localPacksService.remove(resourceId))
const customWorldService = new CustomWorldService({ catalogRegistry, localPacksDir: paths.localPacks, resourceStore: store })
const localExtractionService = new LocalExtractionService({
  appsDir: paths.apps,
  localPacksDir: paths.localPacks,
  catalogRegistry,
  corpusService,
  graphService,
  atlasService,
  worldAtlasService,
  searchService,
  markResourceCachesDirty,
})
// Resume interrupted local preparation in the background so the library can open and show
// its indexing indicator instead of holding the whole application behind startup work. A
// server for one call leaves it to the app.
if (!forOneCall) {
  store.resumePendingProcessing().catch(() => undefined)
  readNetworkPreferences()
    .then(({ offlineOnly, onlineMapTiles }) => {
      if (offlineOnly || !onlineMapTiles) return
      return store.refreshLiveServices()
    })
    .catch(() => undefined)
}

const registry = createStudyRegistry(createStudyBackend({
  base: () => `http://127.0.0.1:${port}`,
  cookie: () => `${PAGE_COOKIE}=${pageToken}`,
  installAllowed: () => !forOneCall,
  idempotencyFile: paths.idempotency,
  logFile: () => paths.studyLogFile,
}))
const STUDY_SHARE_STATE_FILE = join(paths.state, 'network-share.json')
const nodeNetworkService = new NodeNetworkService({
  appsDir: paths.apps,
  log: (line) => studyLogger.warn('network', 'node-network', { message: line }),
  getPersistedShareState: async () => {
    try {
      const parsed = JSON.parse(await readFile(STUDY_SHARE_STATE_FILE, 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const gen = Number.parseInt(String(parsed.shareGeneration ?? '1'), 10)
        return {
          enabled: parsed.enabled === true,
          allowEdits: parsed.allowEdits === true,
          shareGeneration: Number.isSafeInteger(gen) && gen >= 1 ? gen : 1,
        }
      }
    } catch {
      // Missing or unreadable file fails closed to sharing disabled.
    }
    return { enabled: false, allowEdits: false, shareGeneration: 1 }
  },
  savePersistedShareState: async (state) => {
    await mkdir(dirname(STUDY_SHARE_STATE_FILE), { recursive: true, mode: 0o700 })
    const tmp = `${STUDY_SHARE_STATE_FILE}.${process.pid}.${randomUUID()}.tmp`
    try {
      await writeFile(
        tmp,
        `${JSON.stringify({
          format: 'minnex.study.network-share/1',
          enabled: Boolean(state.enabled),
          allowEdits: Boolean(state.allowEdits),
          shareGeneration: Math.max(1, Number(state.shareGeneration) || 1),
        }, null, 2)}\n`,
        { encoding: 'utf8', mode: 0o600 },
      )
      await chmod(tmp, 0o600).catch(() => undefined)
      await rename(tmp, STUDY_SHARE_STATE_FILE)
    } catch (error) {
      await unlink(tmp).catch(() => undefined)
      studyLogger.warn('network', 'share-state-persist-failed', {
        file: STUDY_SHARE_STATE_FILE,
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  },
})
await nodeNetworkService.hydrateShareState()
const installedAppsService = new InstalledAppsService({
  appsDir: paths.apps,
  currentAppId: STUDY_APP_ID,
  currentAppName: registry.name,
  currentAppVersion: PACKAGE.version,
  getComputerName: () => nodeNetworkService.getComputerName(),
})

const responseRequests = new WeakMap()

let vite = null
// Requests in progress and the time of the last one: a server that memex-study started stops only when it is idle.
let requestsInFlight = 0
let lastRequestAt = Date.now()
const server = createServer(async (request, response) => {
  responseRequests.set(response, request)
  requestsInFlight += 1
  lastRequestAt = Date.now()
  response.once('close', () => {
    requestsInFlight -= 1
    lastRequestAt = Date.now()
  })
  applyLocalSecurityHeaders(response, { developmentMode })
  try {
    const method = (request.method ?? 'GET').toUpperCase()
    const remoteAddress = request.socket?.remoteAddress ?? ''
    const rawUrl = new URL(request.url ?? '/', 'http://127.0.0.1')

    const hostProblem = validateLocalRequest(request, port)
    if (hostProblem) {
      const candidatePath = stripPrefixPath(rawUrl.pathname, STUDY_GATEWAY_PREFIX)
      const surfaceKind = routeKind(rawUrl.pathname) !== 'ui'
        ? routeKind(rawUrl.pathname)
        : routeKind(candidatePath)
      if (surfaceKind !== 'ui') {
        await handleSurface(request, response, surfaceKind, { url: rawUrl, remoteAddress })
      } else {
        sendProblem(response, hostProblem.status, hostProblem.code, hostProblem.message)
      }
      return
    }

    const gateway = resolveGatewayContext(request, {
      app: STUDY_APP_ID,
      launchToken: apiToken,
      remoteAddress,
    })
    if (!gateway.ok) {
      sendProblem(response, gateway.problem.status, gateway.problem.code, gateway.problem.message)
      return
    }

    let effectivePathname = rawUrl.pathname
    let effectiveBasePath = '/'
    if (gateway.prefix) {
      effectivePathname = stripPrefixPath(rawUrl.pathname, gateway.prefix)
      effectiveBasePath = gateway.basePath
    } else if (rawUrl.pathname === STUDY_GATEWAY_PREFIX && (method === 'GET' || method === 'HEAD')) {
      response.statusCode = 302
      response.setHeader('cache-control', 'no-store')
      response.setHeader('location', `${STUDY_GATEWAY_PREFIX}/${rawUrl.search}`)
      response.end()
      return
    } else if (rawUrl.pathname.startsWith(`${STUDY_GATEWAY_PREFIX}/`)) {
      effectivePathname = stripPrefixPath(rawUrl.pathname, STUDY_GATEWAY_PREFIX)
      effectiveBasePath = `${STUDY_GATEWAY_PREFIX}/`
    }

    const rawSubPath = extractRawSubPath(
      request.url ?? '/',
      gateway.prefix || (rawUrl.pathname === STUDY_GATEWAY_PREFIX || rawUrl.pathname.startsWith(`${STUDY_GATEWAY_PREFIX}/`) ? STUDY_GATEWAY_PREFIX : ''),
    )
    const url = new URL(`${effectivePathname}${rawUrl.search}`, `http://${request.headers.host ?? 'localhost'}`)

    // Dual-boundary zero-trust gate for gateway-forwarded remote viewers (Finding 1, 2, 3):
    // Enforces X-Forwarded-Proto: https, LIVE Study sharing state (even on loopback Host!),
    // canonicalized host-admin blocks across raw un-decoded URLs, and edit grants on mutations.
    if (gateway.remoteViewer) {
      const liveShareState = await nodeNetworkService.getLiveStudyShareState()
      const boundaryDecision = authorizeStudyBoundaryRequest(request, gateway, {
        shareState: liveShareState,
        rawSubPath,
      })
      if (!boundaryDecision.ok) {
        sendProblem(
          response,
          boundaryDecision.problem.status,
          boundaryDecision.problem.code,
          boundaryDecision.problem.message,
        )
        return
      }
    }

    const kind = routeKind(url.pathname)
    if (kind !== 'ui') {
      await handleSurface(request, response, kind, { url, gateway, remoteAddress })
      return
    }

    const authenticated = gateway.gatewayForwarded || hasPageCookie(request.headers.cookie, pageToken)
    if (!authenticated) {
      response.setHeader('cache-control', 'no-store')
      sendProblem(response, 401, 'unauthorized', 'Open Minnex Study from its app, or run minnex-study open.')
      return
    }

    if (gateway.remoteViewer && (isHostAdminMutation(method, rawSubPath) || isHostAdminMutation(method, url.pathname))) {
      sendProblem(response, HOST_ADMIN_FORBIDDEN.status, HOST_ADMIN_FORBIDDEN.code, HOST_ADMIN_FORBIDDEN.message)
      return
    }

    if (url.pathname.startsWith('/api/')) {
      const offerFile = method === 'POST' && /\/offer-file$/u.test(url.pathname)
      const localPackUpload = method === 'POST' && (
        url.pathname === '/api/local-packs/preview' || url.pathname === '/api/local-packs/import'
      )
      const apiProblem = validateLocalRequest(request, port, {
        apiRequest: true,
        sessionToken: pageToken,
        allowedMediaTypes: offerFile
          ? ['application/octet-stream']
          : localPackUpload
            ? ['application/json', 'multipart/form-data', 'application/octet-stream']
            : ['application/json'],
        gatewayForwarded: gateway.gatewayForwarded,
        expectedOrigin: gateway.forwardedOrigin,
        forwardedOriginMalformed: gateway.forwardedOriginMalformed,
      })
      if (apiProblem) {
        sendProblem(response, apiProblem.status, apiProblem.code, apiProblem.message)
        return
      }
      await handleApi(request, response, url, gateway)
      return
    }

    if (vite) {
      if (effectivePathname !== rawUrl.pathname) {
        request.url = `${url.pathname}${url.search}`
      }
      vite.middlewares(request, response, (error) => {
        if (error) sendProblem(response, 500, 'development-server-error', error.message)
      })
      return
    }
    await serveApplication(request, response, url, { basePath: effectiveBasePath })
  } catch (error) {
    if (error?.requestProblem) {
      sendProblem(response, error.requestProblem.status, error.requestProblem.code, error.requestProblem.message)
    } else {
      sendProblem(response, 500, 'server-error', error instanceof Error ? error.message : String(error))
    }
  }
})

// /health, /auth and /api/v1 of contracts/surfaces.md, with the request checks of @tjalve/minnex-surfaces.
async function handleSurface(request, response, kind, { url = new URL(request.url ?? '/', 'http://127.0.0.1'), gateway = null, remoteAddress = request.socket?.remoteAddress } = {}) {
  const method = (request.method ?? 'GET').toUpperCase()
  const send = (status, body) => sendJson(response, status, body)
  // Defense-in-depth: paired remote viewers can probe GET/HEAD /health when sharing is on,
  // but must never access host-local /auth or /api/v1/* surface capabilities (including /api/v1/auth/code).
  if (gateway?.remoteViewer && kind !== 'health') {
    sendProblem(response, HOST_ADMIN_FORBIDDEN.status, HOST_ADMIN_FORBIDDEN.code, HOST_ADMIN_FORBIDDEN.message)
    return
  }
  let checkedHeaders = request.headers
  if (
    gateway?.gatewayForwarded
    && gateway.forwardedOrigin
    && typeof request.headers.origin === 'string'
    && request.headers.origin.toLowerCase() === gateway.forwardedOrigin.toLowerCase()
  ) {
    checkedHeaders = { ...request.headers, origin: `http://${String(request.headers.host ?? '').toLowerCase()}` }
  }
  const failure = checkRequest({ method, headers: checkedHeaders, remoteAddress }, kind, { app: STUDY_APP_ID, port, token: apiToken })
  if (failure) {
    const { status, body } = errorBody(failure)
    send(status, body)
    return
  }
  if (kind === 'health') {
    if (method !== 'GET' && method !== 'HEAD') {
      send(405, { error: { code: 'method_not_allowed', message: 'Use GET /health.' } })
      return
    }
    send(200, { status: 'ok', app: STUDY_APP_ID, version: registry.version })
    return
  }
  if (kind === 'auth') {
    // minnex-study open gets a code from POST /api/v1/auth/code and opens /auth?code=<code> in the browser.
    if (method !== 'GET' || !authCodes.redeem(url.searchParams.get('code') ?? '')) {
      send(401, { error: { code: 'unauthorized', message: 'The code is used or expired.', hint: 'Run minnex-study open again.' } })
      return
    }
    const authBasePath = gateway?.prefix ? `${gateway.prefix}/` : '/'
    response.statusCode = 302
    response.setHeader('cache-control', 'no-store')
    response.setHeader('set-cookie', `${PAGE_COOKIE}=${pageToken}; HttpOnly; SameSite=Strict; Path=${authBasePath}`)
    response.setHeader('location', authBasePath)
    response.end()
    return
  }
  const origin = forwardedOrigin(request.headers[ORIGIN_HEADER])
  if (kind === 'api') {
    const trimmedPath = url.pathname.replace(/\/+$/u, '')
    const isMetaRoute = trimmedPath === '/api/v1'
      || trimmedPath === '/api/v1/openapi.json'
      || trimmedPath === '/api/v1/uploads'
      || trimmedPath === '/api/v1/auth/code'
      || trimmedPath.startsWith('/api/v1/files/')
    if (!isMetaRoute && trimmedPath.startsWith('/api/v1/')) {
      let capabilityId = null
      try {
        capabilityId = decodeURIComponent(trimmedPath.slice('/api/v1/'.length))
      } catch {
        capabilityId = null
      }
      if (capabilityId && registry.get(capabilityId)) {
        try {
          const allowHeader = request.headers[ALLOW_HEADER]
          const allowedGroups = typeof allowHeader === 'string'
            ? parsePermissionGroups(allowHeader, { field: 'allow' })
            : origin === 'agent'
              ? (await preferencesStore.getSurfacesPermissions()).mcpPermissions
              : (await preferencesStore.getSurfacesPermissions()).apiPermissions
          assertCapabilityAllowed(capabilityId, allowedGroups, { surface: origin === 'agent' ? 'mcp' : 'api' })
        } catch (error) {
          const { status, body } = errorBody(error instanceof SurfaceError ? error : new SurfaceError('forbidden', String(error)))
          response.setHeader('cache-control', 'no-store')
          send(status, body)
          return
        }
      }
    }
  }
  const answer = await handleApiV1(registry, {
    method,
    path: url.pathname,
    query: url.searchParams,
    contentType: String(request.headers['content-type'] ?? ''),
    body: (limit) => readLimitedBody(request, limit),
  }, { files: apiFiles, authCodes, origin, maxUploadBytes: MAX_JSON_BYTES })
  response.setHeader('cache-control', 'no-store')
  if ('data' in answer) {
    sendBufferedResponse(request, response, answer.status, Buffer.from(answer.data), answer.mediaType)
    return
  }
  send(answer.status, answer.body)
}

async function readLimitedBody(request, limit) {
  const chunks = []
  let length = 0
  let over = false
  for await (const chunk of request) {
    length += chunk.length
    if (length > limit) over = true
    else chunks.push(chunk)
  }
  return over ? null : Buffer.concat(chunks)
}

if (developmentMode) {
  const { createServer: createViteServer } = await import('vite')
  vite = await createViteServer({
    root: repositoryRoot,
    appType: 'spa',
    server: { middlewareMode: true, hmr: { server } },
  })
}

// The token file is written before the server listens, so that a client that finds the server finds the token.
const tokenFile = join(paths.state, 'token')
await writeTokenFile(tokenFile, apiToken)
await new Promise((resolveListening, rejectListening) => {
  server.once('error', rejectListening)
  server.listen(port, '127.0.0.1', () => {
    server.off('error', rejectListening)
    resolveListening()
  })
})
{
  const address = server.address()
  port = typeof address === 'object' && address ? address.port : port
}
const serverUrl = `http://127.0.0.1:${port}`
// The app record (contracts/surfaces.md): the token file first, then the record when the listener is ready.
// Other apps, agents and minnex-study find Study through it.
await writeAppRecord({
  format: APP_RECORD_FORMAT,
  app: STUDY_APP_ID,
  name: registry.name,
  kind: 'app',
  version: registry.version,
  executable: process.execPath,
  mcp: studyMcpCommand(),
  running: { pid: process.pid, startedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), url: serverUrl, tokenFile },
}, { apps: paths.apps })
process.stdout.write(`Minnex Study ${developmentMode ? 'development' : 'local'} server: ${serverUrl}\n`)
process.stdout.write(`Data folder: ${String(paths.data).replace(/[\r\n]+/g, ' ')}\n`)
studyLogger.info('server', 'listening', { url: serverUrl, port, logFile: paths.studyLogFile })
// The books' graphs are made while the reader is still choosing a book, so the first one opens at once. A failure
// here is told again to whoever asks for the graph.
setTimeout(() => { graphService.corpusGraph(HISTORICAL_LITERATURE_CORPUS_ID).catch(() => undefined) }, 1500).unref()
// The desktop shell sets the page cookie in its window session before it loads the first page.
process.parentPort?.postMessage({ type: 'page-cookie', name: PAGE_COOKIE, value: pageToken })
if (!process.parentPort && !process.argv.includes('--attached')) {
  process.stdout.write('Open it in a browser with: minnex-study open (or pnpm cli open)\n')
}
process.stdout.write(`MINNEX_STUDY_READY ${JSON.stringify({ port, url: serverUrl })}\n`)
// Quiet work after a start: fetch missing companion evidence for installed works, look for
// updates, and (only when explicitly configured) look for a newer catalog.
if (!forOneCall) {
  setTimeout(() => {
    void readNetworkPreferences()
      .then(({ offlineOnly }) => (offlineOnly ? undefined : store.ensureInstalledWorkCompanions()))
      .catch(() => undefined)
  }, 3_000).unref()
}
scheduleUpdateCheck(store, preferencesStore)
if (process.env.MINNEX_STUDY_CATALOG_URL) {
  setTimeout(() => {
    void readNetworkPreferences()
      .then(({ offlineOnly }) => (offlineOnly ? false : refreshCatalogUpdate(catalogUpdateFile, catalogRevision)))
      .catch(() => undefined)
  }, 30_000).unref()
}

let stopping = null
// Stops in order: the record says Study is stopped, the server closes, then the app lock goes.
function stopStudy(exitCode = 0) {
  stopping ??= (async () => {
    try { await markStopped(STUDY_APP_ID, { apps: paths.apps }) } catch { /* a reader finds the process gone */ }
    await new Promise((resolveClosed) => {
      server.close(() => resolveClosed())
      server.closeAllConnections()
      setTimeout(resolveClosed, 2000).unref()
    })
    await vite?.close().catch(() => undefined)
    await ohmTilesService.close().catch(() => undefined)
    await backgroundMapService.close().catch(() => undefined)
    await appLock.release().catch(() => undefined)
    process.exit(exitCode)
  })()
  return stopping
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.once(signal, () => void stopStudy(0))
// --attached: memex-study started this server, and closes its standard input when it is done (or ends). The server
// stops then. With --linger (a server for one call) it stops when no request came for LINGER_MS: other memex-study
// calls may have found it through the app record meanwhile, and they finish first.
const LINGER_MS = process.argv.includes('--linger') ? 2_000 : 0
if (process.argv.includes('--attached')) {
  const stopWhenIdle = () => {
    const check = () => {
      if (requestsInFlight === 0 && Date.now() - lastRequestAt >= LINGER_MS) void stopStudy(0)
      else setTimeout(check, 200)
    }
    check()
  }
  process.stdin.on('end', stopWhenIdle)
  process.stdin.on('error', stopWhenIdle)
  process.stdin.resume()
}
// The desktop shell runs the server as an Electron utility process and asks it to stop by message.
process.parentPort?.on('message', (event) => {
  if (event?.data?.type === 'stop') void stopStudy(0)
})

async function handleApi(request, response, url, gateway = { viaGateway: false, remoteViewer: false }) {
  if (request.method === 'GET' && url.pathname === '/api/health') {
    sendJson(response, 200, { ok: true, offlineCapable: true })
    return
  }

  if (url.pathname === '/api/network' || url.pathname.startsWith('/api/network/')) {
    await handleNetworkApi(request, response, url, gateway)
    return
  }

  if (url.pathname === '/api/apps' || url.pathname.startsWith('/api/apps/')) {
    await handleAppsApi(request, response, url, gateway)
    return
  }

  if (url.pathname === '/api/previews/wikipedia') {
    if (request.method !== 'GET') {
      sendProblem(response, 405, 'method-not-allowed', 'Wikipedia previews only accept GET.')
      return
    }
    const { onlinePreviews } = await readNetworkPreferences()
    if (!onlinePreviews) {
      sendProblem(response, 403, 'offline-mode', 'Online source previews are disabled in Settings.')
      return
    }
    sendJson(response, 200, await wikipediaPreviewService.preview(url.searchParams.get('url') ?? ''))
    return
  }

  if (url.pathname === '/api/previews/source') {
    if (request.method !== 'GET') {
      sendProblem(response, 405, 'method-not-allowed', 'Source previews only accept GET.')
      return
    }
    const { onlinePreviews } = await readNetworkPreferences()
    if (!onlinePreviews) {
      sendProblem(response, 403, 'offline-mode', 'Online source previews are disabled in Settings.')
      return
    }
    sendJson(response, 200, await knowledgePreviewService.preview(url.searchParams.get('url') ?? ''))
    return
  }

  if (url.pathname === '/api/storage/info') {
    if (request.method !== 'GET') {
      sendProblem(response, 405, 'method-not-allowed', 'Storage info only accepts GET.')
      return
    }
    const emptySize = { bytes: 0, files: 0, complete: true, stoppedBy: null, skipped: 0 }
    const [warnings, dataSize, packsSize, tileCacheSize, migrationBackups] = await Promise.all([
      locationWarnings(paths, { platform: process.platform, env: storageEnv, home: homedir() }).catch(() => []),
      folderSize(paths.data).catch(() => emptySize),
      folderSize(packStoreRoot).catch(() => emptySize),
      folderSize(paths.tiles).catch(() => emptySize),
      summarizeStudyMigrationBackups(paths),
    ])
    const dataBytes = dataSize.bytes
    const packsBytes = packsSize.bytes
    const tileCacheBytes = tileCacheSize.bytes
    sendJson(response, 200, {
      dataDir: paths.data,
      packsDir: packStoreRoot,
      cacheDir: paths.cache,
      warnings,
      migrationBackups,
      sizes: {
        dataBytes,
        packsBytes,
        tileCacheBytes,
        totalBytes: dataBytes + packsBytes + tileCacheBytes,
      },
    })
    return
  }

  if (url.pathname === '/api/storage/clear-tile-cache') {
    if (request.method !== 'POST') {
      sendProblem(response, 405, 'method-not-allowed', 'Clearing the tile cache requires POST.')
      return
    }
    await readJsonBody(request, validateLibraryBody)
    const clearedBytes = await backgroundMapService.clearTileCache()
    sendJson(response, 200, { clearedBytes })
    return
  }

  if (url.pathname === '/api/storage/delete-migration-backups') {
    if (request.method !== 'POST') {
      sendProblem(response, 405, 'method-not-allowed', 'Deleting migration backups requires POST.')
      return
    }
    if (gateway.remoteViewer) {
      sendProblem(response, HOST_ADMIN_FORBIDDEN.status, HOST_ADMIN_FORBIDDEN.code, HOST_ADMIN_FORBIDDEN.message)
      return
    }
    await readJsonBody(request, validateLibraryBody)
    const result = await deleteStudyMigrationBackups(paths)
    sendJson(response, 200, result)
    return
  }

  if (url.pathname === '/api/storage/locations') {
    if (request.method !== 'PUT') {
      sendProblem(response, 405, 'method-not-allowed', 'Updating storage folders requires PUT.')
      return
    }
    if (gateway.remoteViewer) {
      sendProblem(response, HOST_ADMIN_FORBIDDEN.status, HOST_ADMIN_FORBIDDEN.code, HOST_ADMIN_FORBIDDEN.message)
      return
    }
    try {
      const body = await readJsonBody(request, validateLibraryBody)
      const saved = await updateStudyStorageLocations({
        dataDir: body.dataDir,
        packsDir: body.packsDir,
        env: storageEnv,
      })
      sendJson(response, 200, saved)
    } catch (error) {
      respondServiceError(response, error)
    }
    return
  }

  if (url.pathname === '/api/app-updates' || url.pathname.startsWith('/api/app-updates/')) {
    try {
      if (url.pathname === '/api/app-updates/status') {
        if (request.method !== 'GET') {
          sendProblem(response, 405, 'method-not-allowed', 'App update status only accepts GET.')
          return
        }
        sendJson(response, 200, await appUpdatesService.getStatus())
        return
      }
      if (gateway.remoteViewer) {
        sendProblem(response, HOST_ADMIN_FORBIDDEN.status, HOST_ADMIN_FORBIDDEN.code, HOST_ADMIN_FORBIDDEN.message)
        return
      }
      if (url.pathname === '/api/app-updates/settings') {
        if (request.method !== 'PUT') {
          sendProblem(response, 405, 'method-not-allowed', 'App update settings require PUT.')
          return
        }
        const body = await readJsonBody(request, validateLibraryBody)
        sendJson(response, 200, await appUpdatesService.updateSettings(body))
        return
      }
      if (url.pathname === '/api/app-updates/check') {
        if (request.method !== 'POST') {
          sendProblem(response, 405, 'method-not-allowed', 'Checking for app updates requires POST.')
          return
        }
        await readJsonBody(request, validateLibraryBody)
        sendJson(response, 200, await appUpdatesService.checkForUpdates())
        return
      }
      if (url.pathname === '/api/app-updates/install') {
        if (request.method !== 'POST') {
          sendProblem(response, 405, 'method-not-allowed', 'Installing an app update requires POST.')
          return
        }
        await readJsonBody(request, validateLibraryBody)
        sendJson(response, 200, await appUpdatesService.installUpdate())
        return
      }
      if (url.pathname === '/api/app-updates/restore-previous') {
        if (request.method !== 'POST') {
          sendProblem(response, 405, 'method-not-allowed', 'Restoring a previous version requires POST.')
          return
        }
        await readJsonBody(request, validateLibraryBody)
        sendJson(response, 200, await appUpdatesService.restorePreviousVersion())
        return
      }
      sendProblem(response, 404, 'not-found', 'Unknown app updates endpoint.')
    } catch (error) {
      respondServiceError(response, error)
    }
    return
  }

  if (url.pathname === '/api/about') {
    if (request.method !== 'GET') {
      sendProblem(response, 405, 'method-not-allowed', 'About info only accepts GET.')
      return
    }
    const notices = await readFile(join(repositoryRoot, 'THIRD-PARTY-NOTICES.md'), 'utf8').catch(() => '')
    sendJson(response, 200, {
      name: registry.name,
      version: PACKAGE.version,
      license: PACKAGE.license,
      notices,
    })
    return
  }

  if (url.pathname === '/api/preferences') {
    try {
      if (request.method === 'GET') sendJson(response, 200, { values: await preferencesStore.read() })
      else if (request.method === 'PUT') {
        const body = await readJsonBody(request, validateLibraryBody)
        if (body.surfaces !== undefined) {
          if (gateway.remoteViewer) {
            sendProblem(response, HOST_ADMIN_FORBIDDEN.status, HOST_ADMIN_FORBIDDEN.code, HOST_ADMIN_FORBIDDEN.message)
            return
          }
          await preferencesStore.updateSurfacesPermissions(body.surfaces)
        }
        const rawValues = body.values === undefined ? (body.surfaces !== undefined ? {} : body) : body.values
        const normalized = rawValues && typeof rawValues === 'object' && !Array.isArray(rawValues)
          ? Object.fromEntries(Object.entries(rawValues).map(([key, value]) => [key, typeof value === 'boolean' ? String(value) : value]))
          : rawValues
        if (gateway.remoteViewer && normalized && typeof normalized === 'object') {
          const touchesHostOnlyPref = Object.keys(normalized).some((key) => {
            const lower = key.toLowerCase()
            return (
              lower === 'offlineonly'
              || lower === 'onlinepreviews'
              || lower === 'onlinemaptiles'
              || lower === 'autoupdate'
              || lower === 'automaticupdates'
              || lower.startsWith('surfaces.')
              || lower.startsWith('network.')
            )
          })
          if (touchesHostOnlyPref) {
            sendProblem(response, HOST_ADMIN_FORBIDDEN.status, HOST_ADMIN_FORBIDDEN.code, HOST_ADMIN_FORBIDDEN.message)
            return
          }
        }
        const values = Object.keys(normalized ?? {}).length > 0
          ? await preferencesStore.update(normalized)
          : await preferencesStore.read()
        if (normalized && Object.hasOwn(normalized, 'offlineOnly')) {
          appUpdatesService.notifyOfflineOnly(readBooleanPreference(values, 'offlineOnly', false))
        }
        sendJson(response, 200, { values })
      } else sendProblem(response, 405, 'method-not-allowed', 'Preferences accept GET and PUT.')
    } catch (error) {
      respondServiceError(response, error)
    }
    return
  }

  if (url.pathname === '/api/settings') {
    try {
      if (request.method === 'GET') {
        const [values, surfaces] = await Promise.all([
          preferencesStore.read(),
          preferencesStore.getSurfacesPermissions(),
        ])
        appUpdatesService.notifyOfflineOnly(readBooleanPreference(values, 'offlineOnly', false))
        sendJson(response, 200, { values, surfaces })
      } else if (request.method === 'PUT') {
        if (gateway.remoteViewer) {
          sendProblem(response, HOST_ADMIN_FORBIDDEN.status, HOST_ADMIN_FORBIDDEN.code, HOST_ADMIN_FORBIDDEN.message)
          return
        }
        const body = await readJsonBody(request, validateLibraryBody)
        if (body.values && typeof body.values === 'object' && !Array.isArray(body.values)) {
          const normalized = Object.fromEntries(
            Object.entries(body.values).map(([key, value]) => [key, typeof value === 'boolean' ? String(value) : value]),
          )
          await preferencesStore.update(normalized)
        }
        if (body.surfaces !== undefined) {
          await preferencesStore.updateSurfacesPermissions(body.surfaces)
        }
        const [values, surfaces] = await Promise.all([
          preferencesStore.read(),
          preferencesStore.getSurfacesPermissions(),
        ])
        appUpdatesService.notifyOfflineOnly(readBooleanPreference(values, 'offlineOnly', false))
        sendJson(response, 200, { values, surfaces })
      } else {
        sendProblem(response, 405, 'method-not-allowed', 'Settings accept GET and PUT.')
      }
    } catch (error) {
      respondServiceError(response, error)
    }
    return
  }

  if (await handleCustomWorldRoutes(request, response, url, { customWorldService, sendJson, sendProblem, sendBufferedResponse })) {
    return
  }

  if (await handleShowcaseRoutes(request, response, url, { store, customWorldService, markResourceCachesDirty, sendJson, sendProblem })) {
    return
  }

  if (request.method === 'GET' && url.pathname === '/api/resources') {
    sendJson(response, 200, { resources: visibleResources(await store.listResources()) })
    return
  }

  if (url.pathname === '/api/catalogs' || url.pathname.startsWith('/api/catalogs/')) {
    await handleCatalogsApi(request, response, url)
    return
  }

  if (url.pathname === '/api/local-packs' || url.pathname.startsWith('/api/local-packs/')) {
    await handleLocalPacksApi(request, response, url)
    return
  }

  if (url.pathname === '/api/corpora' || url.pathname.startsWith('/api/corpora/')) {
    await handleCorpusApi(request, response, url)
    return
  }

  if (url.pathname === '/api/library/notebook' || url.pathname.startsWith('/api/library/notebook/')) {
    await handleNotebookApi(request, response, url, { notesStore, linkResolver, libraryStore, legacyMigration })
    return
  }

  if (url.pathname === '/api/library' || url.pathname.startsWith('/api/library/')) {
    await handleLibraryApi(request, response, url)
    return
  }

  if (url.pathname === '/api/search' || url.pathname.startsWith('/api/search/')) {
    await handleSearchApi(request, response, url)
    return
  }

  if (url.pathname === '/api/atlas' || url.pathname.startsWith('/api/atlas/')) {
    await handleAtlasApi(request, response, url)
    return
  }

  if (url.pathname === '/api/map-backgrounds' || url.pathname.startsWith('/api/map-backgrounds/')) {
    await handleBackgroundMapApi(request, response, url)
    return
  }

  if (url.pathname === '/api/lineage' || url.pathname.startsWith('/api/lineage/')) {
    await handleLineageApi(request, response, url)
    return
  }
  if (url.pathname === '/api/graph' || url.pathname.startsWith('/api/graph/')) {
    await handleGraphApi(request, response, url)
    return
  }

  const match = url.pathname.match(/^\/api\/resources\/([^/]+)(?:\/(.+))?$/)
  if (!match) {
    sendProblem(response, 404, 'not-found', 'The requested local API route does not exist.')
    return
  }
  const resourceId = decodeURIComponent(match[1])
  const action = match[2] ?? ''
  const resource = store.findResource(resourceId)
  if (!resource) {
    sendProblem(response, 404, 'not-found', `Unknown resource ${resourceId}.`)
    return
  }

  if (request.method === 'GET' && action === '') {
    sendJson(response, 200, await store.getResource(resourceId))
    return
  }
  // A live service is checked from the reader's browser: its publisher may turn away requests
  // that do not come from a browser. The plan names the TileJSON and the sample tiles to fetch.
  if (request.method === 'GET' && action === 'live-plan') {
    if (resource.delivery !== 'live') {
      sendProblem(response, 409, 'incompatible', 'This resource is not a live service.')
      return
    }
    const { offlineOnly, onlineMapTiles } = await readNetworkPreferences()
    if (offlineOnly || !onlineMapTiles) {
      sendProblem(response, 403, 'offline-mode', onlineMapDisabledMessage(offlineOnly))
      return
    }
    sendJson(response, 200, { tileJsonUrl: resource.validator.tileJsonUrl, tileChecks: resource.validator.tileChecks })
    return
  }
  if (request.method === 'POST' && action === 'browser-check') {
    const { offlineOnly, onlineMapTiles } = await readNetworkPreferences()
    if (offlineOnly || !onlineMapTiles) {
      sendProblem(response, 403, 'offline-mode', onlineMapDisabledMessage(offlineOnly))
      return
    }
    const answer = await readJsonBody(request, validateBrowserCheckBody)
    sendJson(response, 200, await store.acceptBrowserLiveCheck(resourceId, answer))
    return
  }
  if (request.method === 'GET' && action === 'manifest') {
    const manifest = await store.readActiveManifest(resourceId)
    if (!manifest) sendProblem(response, 404, 'not-installed', 'This resource has no active installed version.')
    else {
      const { directory: _directory, ...publicManifest } = manifest
      sendJson(response, 200, publicManifest)
    }
    return
  }
  if (request.method === 'GET' && action.startsWith('files/')) {
    await serveInstalledAsset(request, response, resource, decodeURIComponent(action.slice(6)))
    return
  }
  if (request.method === 'POST' && action === 'offer-file') {
    try {
      const fileName = url.searchParams.get('name') ?? ''
      const declaredBytes = declaredBodyBytes(request)
      sendJson(response, 200, await store.offerPublisherFile(resourceId, fileName, request, { declaredBytes }))
    } catch (error) {
      respondOfferFileError(response, error)
    }
    return
  }
  if (request.method === 'POST' && action === 'offer-folder') {
    try {
      const body = await readJsonBody(request, validateOfferFolderBody)
      sendJson(response, 200, await store.offerPublisherFolder(resourceId, body.folder ?? null))
    } catch (error) {
      respondOfferFileError(response, error)
    }
    return
  }

  if (request.method !== 'POST') {
    sendProblem(response, 405, 'method-not-allowed', 'This route does not accept that method.')
    return
  }

  const body = await readJsonBody(request)
  switch (action) {
    case 'check': {
      const { offlineOnly, onlineMapTiles } = await readNetworkPreferences()
      if (offlineOnly || !onlineMapTiles) {
        sendProblem(response, 403, 'offline-mode', onlineMapDisabledMessage(offlineOnly))
        return
      }
      sendJson(response, 200, await store.checkLiveService(resourceId))
      return
    }
    case 'acquire': {
      try {
        const state = await store.start(resourceId, { acceptPublishedVersion: body.acceptPublishedVersion === true })
        if (resource.kind === 'corpus' && resource.work) {
          const { offlineOnly } = await readNetworkPreferences().catch(() => ({ offlineOnly: false }))
          if (!offlineOnly) void store.ensureWorkEvidenceCompanions(resource.work).catch(() => undefined)
        }
        sendJson(response, 202, state)
      } catch (error) {
        if (error?.resourceFailure?.code === 'license-acceptance-required') {
          sendJson(response, 409, { error: error.resourceFailure })
          return
        }
        throw error
      }
      return
    }
    case 'pause':
      sendJson(response, 200, await store.pause(resourceId))
      return
    case 'retry': {
      const state = await store.retry(resourceId, { acceptPublishedVersion: body.acceptPublishedVersion === true })
      if (resource.kind === 'corpus' && resource.work) {
        const { offlineOnly } = await readNetworkPreferences().catch(() => ({ offlineOnly: false }))
        if (!offlineOnly) void store.ensureWorkEvidenceCompanions(resource.work).catch(() => undefined)
      }
      sendJson(response, 202, state)
      return
    }
    case 'compare-update':
      sendJson(response, 200, await store.compareUpdate(resourceId))
      return
    case 'stage-update':
      sendJson(response, 200, await store.stageUpdate(resourceId))
      return
    case 'accept-update':
      sendJson(response, 202, await store.acceptStagedUpdate(resourceId))
      return
    case 'remove': {
      const result = await store.remove(resourceId, { confirmDependencies: body.confirmDependencies === true })
      // A removed resource must be invisible to the targeted service caches immediately --
      // never held back by an active-manifest cache -- without wiping unrelated resources.
      if (!result.blocked) markResourceCachesDirty(resourceId)
      sendJson(response, result.blocked ? 409 : 200, result)
      return
    }
    default:
      sendProblem(response, 404, 'not-found', 'The requested resource operation does not exist.')
  }
}

async function serveInstalledAsset(request, response, resource, assetId) {
  const asset = resource.assets.find((candidate) => candidate.id === assetId)
  if (!asset) {
    sendProblem(response, 404, 'not-found', `Unknown asset ${assetId}.`)
    return
  }
  // Content behind an honest error state must never serve even while the active manifest
  // survives on disk as retry evidence (failed recovery keeps it for a later repair).
  const record = await store.getResource(resource.id)
  if (!record?.state?.activeVersion) {
    sendProblem(response, 404, 'not-installed', 'This resource has no active installed version.')
    return
  }
  const manifest = await store.readActiveManifest(resource.id)
  if (!manifest) {
    sendProblem(response, 404, 'not-installed', 'This resource has no active installed version.')
    return
  }
  let handle
  let file
  try {
    ({ handle, file } = await verifyOpenedManagedFile(manifest.directory, asset.name))
  } catch (error) {
    const message = error?.resourceFailure?.message ?? 'The installed asset is not a managed regular file.'
    sendProblem(response, 400, 'invalid-path', message)
    return
  }
  const range = parseRange(request.headers.range, file.size)
  response.setHeader('accept-ranges', 'bytes')
  response.setHeader('content-type', contentType(asset.name))
  response.setHeader('cache-control', 'private, max-age=31536000, immutable')

  if (range) {
    response.statusCode = 206
    response.setHeader('content-range', `bytes ${range.start}-${range.end}/${file.size}`)
    response.setHeader('content-length', range.end - range.start + 1)
    handle.createReadStream({ ...range, autoClose: true }).pipe(response)
  } else {
    response.statusCode = 200
    response.setHeader('content-length', file.size)
    handle.createReadStream({ autoClose: true }).pipe(response)
  }
}

async function serveApplication(request, response, url, { basePath = '/' } = {}) {
  const distributionRoot = join(repositoryRoot, 'dist')
  const indexHtmlPath = join(distributionRoot, 'index.html')
  const requested = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '')
  let filePath = resolve(distributionRoot, requested || 'index.html')
  if (!filePath.startsWith(resolve(distributionRoot) + sep)) {
    sendProblem(response, 400, 'invalid-path', 'The requested application path is invalid.')
    return
  }

  try {
    const file = await stat(filePath)
    if (file.isDirectory()) filePath = join(filePath, 'index.html')
    await access(filePath)
  } catch {
    filePath = indexHtmlPath
  }

  try {
    const file = await stat(filePath)
    const mime = contentType(filePath)
    if (filePath === indexHtmlPath) {
      let html = await readFile(filePath, 'utf8')
      if (basePath !== '/') {
        html = injectBasePathHtml(html, basePath)
      }
      appendVaryHeader(response, 'X-Forwarded-Prefix')
      sendBufferedResponse(request, response, 200, Buffer.from(html, 'utf8'), mime)
      return
    }
    if (isCompressibleContentType(mime) && file.size <= 16 * 1024 * 1024 && !request.headers.range) {
      const body = await readFile(filePath)
      sendBufferedResponse(request, response, 200, body, mime)
      return
    }
    response.statusCode = 200
    response.setHeader('content-type', mime)
    response.setHeader('content-length', file.size)
    if (request.method === 'HEAD') {
      response.end()
      return
    }
    createReadStream(filePath).pipe(response)
  } catch {
    sendProblem(response, 503, 'application-not-built', 'Run pnpm build before starting the production server.')
  }
}

async function handleNetworkApi(request, response, url, gateway) {
  if (url.pathname === '/api/network/status') {
    if (request.method !== 'GET') {
      sendProblem(response, 405, 'method-not-allowed', 'Network status only accepts GET.')
      return
    }
    sendJson(response, 200, await nodeNetworkService.getStatus({
      viaGateway: gateway.viaGateway,
      remoteViewer: gateway.remoteViewer,
    }))
    return
  }
  if (url.pathname === '/api/network/settings') {
    if (request.method !== 'PUT') {
      sendProblem(response, 405, 'method-not-allowed', 'Network settings only accept PUT.')
      return
    }
    const body = await readJsonBody(request, validateLibraryBody)
    sendJson(response, 200, await nodeNetworkService.updateSettings(body, { viaGateway: gateway.viaGateway }))
    return
  }
  if (url.pathname === '/api/network/computer-name') {
    if (request.method !== 'PUT') {
      sendProblem(response, 405, 'method-not-allowed', 'Computer name only accepts PUT.')
      return
    }
    const body = await readJsonBody(request, validateLibraryBody)
    sendJson(response, 200, await nodeNetworkService.setComputerName(body.computerName))
    return
  }
  if (url.pathname === '/api/network/pair') {
    if (request.method === 'POST') {
      const body = await readJsonBody(request, validateLibraryBody)
      sendJson(response, 200, await nodeNetworkService.openPairing(body))
      return
    }
    if (request.method === 'DELETE') {
      sendJson(response, 200, await nodeNetworkService.closePairing())
      return
    }
    sendProblem(response, 405, 'method-not-allowed', 'Pairing accepts POST and DELETE.')
    return
  }
  const closeInviteMatch = url.pathname.match(/^\/api\/network\/pair\/([^/]+)\/close$/u)
  if (closeInviteMatch) {
    if (request.method !== 'POST') {
      sendProblem(response, 405, 'method-not-allowed', 'Closing a pairing invite requires POST.')
      return
    }
    const inviteId = decodeRouteSegment(closeInviteMatch[1])
    sendJson(response, 200, await nodeNetworkService.closeInvite(inviteId))
    return
  }
  const deviceMatch = url.pathname.match(/^\/api\/network\/devices\/([^/]+)$/u)
  if (deviceMatch) {
    const deviceId = decodeRouteSegment(deviceMatch[1])
    if (request.method === 'PATCH') {
      const body = await readJsonBody(request, validateLibraryBody)
      sendJson(response, 200, await nodeNetworkService.renameDevice(deviceId, body.label))
      return
    }
    if (request.method === 'DELETE') {
      sendJson(response, 200, await nodeNetworkService.revokeDevice(deviceId))
      return
    }
    sendProblem(response, 405, 'method-not-allowed', 'Paired device actions accept PATCH and DELETE.')
    return
  }
  sendProblem(response, 404, 'not-found', 'The requested network route does not exist.')
}

async function handleAppsApi(request, response, url, gateway) {
  if (url.pathname === '/api/apps') {
    if (request.method !== 'GET') {
      sendProblem(response, 405, 'method-not-allowed', 'Installed apps discovery only accepts GET.')
      return
    }
    sendJson(response, 200, await installedAppsService.listApps({
      viaGateway: gateway.viaGateway,
      remoteViewer: gateway.remoteViewer,
    }))
    return
  }
  const openMatch = url.pathname.match(/^\/api\/apps\/([^/]+)\/open$/u)
  if (openMatch) {
    if (request.method !== 'POST') {
      sendProblem(response, 405, 'method-not-allowed', 'Opening an installed app requires POST.')
      return
    }
    await readJsonBody(request, validateLibraryBody)
    const appId = decodeRouteSegment(openMatch[1])
    sendJson(response, 200, await installedAppsService.openLocalApp(appId))
    return
  }
  sendProblem(response, 404, 'not-found', 'The requested apps route does not exist.')
}

function decodeRouteSegment(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    throw requestError(400, 'invalid-shape', 'The route identifier is not valid.')
  }
}

// What the Library offers: a held or withdrawn resource stays out of it, unless it is already here.
// Any showcase or non-Earth world pack is always hidden in 0.9.0, even if a legacy install exists on disk.
function visibleResources(entries) {
  return entries.filter(({ resource, state }) => {
    if (isShowcaseResourceId(resource.id)) return false
    if (resource.kind === 'world') return false
    if (typeof resource.worldId === 'string' && resource.worldId.trim() !== '' && resource.worldId.trim() !== 'earth') {
      return false
    }
    return !(resource.held || resource.withdrawn) || state.activeVersion
  })
}

// Where a ruler's realm is on the world map: the realm's name, and the drawn realm and the year
// to open it in, or null when the map does not draw it in their years (with optional nearestTarget
// when earlier/later mapped borders exist for that polity family). mapReady is false without the
// world history map, which is a different thing to tell the reader.
async function personOnMap(person, office, worldId = 'earth') {
  return lineageService.personOnMap({ personId: person, officeId: office, worldId, worldAtlasService })
}

const LINEAGE_YEAR_RE = /^-?\d{1,6}$/u
const LINEAGE_WORLD_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/u
const LINEAGE_REALM_NAMES = 4
const LINEAGE_NAME_LENGTH = 120

// /api/lineage/worlds, /offices?q=&world=, /realm?id=&world=, /rulers?id=&name=&year=&world=,
// /succession?office=&from=&to=&world=, /family?office=&from=&to=&world= or ?person=&world=,
// /person?id=&world=, /on-map?person=&office=&world=, /reign?person=&office=&world=,
// /kinship?work=, /book-families?q=&world=, /book-person?id=&world=, /find?q=&world=
async function handleLineageApi(request, response, url) {
  if (request.method !== 'GET') {
    sendProblem(response, 405, 'method-not-allowed', 'Lineage is read-only.')
    return
  }
  const route = url.pathname.slice('/api/lineage/'.length)
  const id = url.searchParams.get('id') ?? ''
  const rawWorld = (url.searchParams.get('world') ?? '').trim()
  if (rawWorld && !LINEAGE_WORLD_RE.test(rawWorld)) {
    sendProblem(response, 400, 'invalid-shape', 'world must be a valid world identifier.')
    return
  }
  const worldId = rawWorld || 'earth'
  const worldOptions = { worldId }
  try {
    if (route === 'worlds') {
      sendJson(response, 200, { worlds: await lineageService.listWorlds() })
      return
    }
    if (route === 'realm' && id) {
      sendJson(response, 200, await lineageService.realm(id, worldOptions))
      return
    }
    if (route === 'offices') {
      sendJson(response, 200, await lineageService.offices(url.searchParams.get('q') ?? '', worldOptions))
      return
    }
    if (route === 'on-map' && url.searchParams.get('person')) {
      sendJson(response, 200, await personOnMap(url.searchParams.get('person'), url.searchParams.get('office') ?? '', worldId))
      return
    }
    if (route === 'reign' && url.searchParams.get('person')) {
      const found = await lineageService.reign({
        personId: url.searchParams.get('person'),
        officeId: url.searchParams.get('office') ?? '',
        worldId,
      })
      if (found) sendJson(response, 200, found)
      else sendProblem(response, 404, 'not-found', 'No installed lineage records a reign for that person.')
      return
    }
    const [from, to, year] = ['from', 'to', 'year'].map((name) => url.searchParams.get(name))
    if ([from, to, year].some((value) => value !== null && !LINEAGE_YEAR_RE.test(value))) {
      sendProblem(response, 400, 'invalid-shape', 'from, to and year must be whole years.')
      return
    }
    const range = { ...(from !== null ? { from: Number(from) } : {}), ...(to !== null ? { to: Number(to) } : {}) }
    const names = url.searchParams.getAll('name').slice(0, LINEAGE_REALM_NAMES).map((name) => name.slice(0, LINEAGE_NAME_LENGTH))
    if (route === 'rulers' && (id || names.length > 0) && year !== null) {
      sendJson(response, 200, await lineageService.rulers({ id, names }, Number(year), worldOptions))
      return
    }
    if (route === 'succession') {
      const found = await lineageService.succession(url.searchParams.get('office') ?? '', range, worldOptions)
      if (found) sendJson(response, 200, found)
      else sendProblem(response, 404, 'not-found', 'No installed lineage records that office.')
      return
    }
    if (route === 'office-skeleton') {
      const found = await lineageService.officeSkeleton(url.searchParams.get('office') ?? '', range, worldOptions)
      if (found) sendJson(response, 200, found)
      else sendProblem(response, 404, 'not-found', 'No installed lineage records that office.')
      return
    }
    if (route === 'family') {
      const genRaw = url.searchParams.get('generations')
      const generations = genRaw !== null && /^[1-4]$/u.test(genRaw) ? Number(genRaw) : undefined
      const found = await lineageService.family({
        office: url.searchParams.get('office') ?? '',
        person: url.searchParams.get('person') ?? '',
        range,
        worldId,
        ...(generations !== undefined ? { generations } : {}),
      })
      if (found) sendJson(response, 200, found)
      else sendProblem(response, 404, 'not-found', 'No installed lineage records that family.')
      return
    }
    if (route === 'person' && id) {
      const found = await lineageService.person(id, worldOptions)
      if (found || url.searchParams.get('optional') === '1') sendJson(response, 200, { ...found, known: Boolean(found) })
      else sendProblem(response, 404, 'not-found', 'No installed lineage records that person.')
      return
    }
    if (route === 'tree' && url.searchParams.get('person')) {
      const found = await lineageService.treeStart(url.searchParams.get('person'), worldOptions)
      if (found) sendJson(response, 200, found)
      else sendProblem(response, 404, 'not-found', 'No installed lineage records that family.')
      return
    }
    if (route === 'people') {
      const ids = url.searchParams.getAll('id').slice(0, 80).map((value) => value.slice(0, 200))
      sendJson(response, 200, { people: await lineageService.treePeople(ids, worldOptions) })
      return
    }
    const paging = () => [url.searchParams.get('offset') ?? '0', url.searchParams.get('limit') ?? '40'].map(Number)
    const badPaging = ([offset, limit]) => ![offset, limit].every((value) => Number.isSafeInteger(value) && value >= 0)
    if (route === 'relatives' && url.searchParams.get('person')) {
      const relation = url.searchParams.get('relation') ?? ''
      const [offset, limit] = paging()
      if (!['parents', 'children', 'partners', 'siblings'].includes(relation) || badPaging([offset, limit])) {
        sendProblem(response, 400, 'invalid-shape', 'relatives needs a relation of parents, children, partners or siblings, and a whole offset and limit.')
        return
      }
      const found = await lineageService.treeRelatives(url.searchParams.get('person'), relation, offset, limit, worldOptions)
      if (found) sendJson(response, 200, found)
      else sendProblem(response, 404, 'not-found', 'No installed lineage records that person.')
      return
    }
    if (route === 'house' && id) {
      const found = await lineageService.house(id, worldOptions)
      if (found) sendJson(response, 200, found)
      else sendProblem(response, 404, 'not-found', 'No installed lineage records that house.')
      return
    }
    if ((route === 'house-members' && id) || (route === 'office-holders' && url.searchParams.get('office'))) {
      const [offset, limit] = paging()
      if (badPaging([offset, limit])) {
        sendProblem(response, 400, 'invalid-shape', 'offset and limit must be whole numbers.')
        return
      }
      const found = route === 'house-members'
        ? await lineageService.houseMembers(id, offset, limit, worldOptions)
        : await lineageService.officeHolders(url.searchParams.get('office'), range, offset, limit, {
            focus: url.searchParams.get('focus') ?? '',
            worldId,
          })
      if (found) sendJson(response, 200, found)
      else sendProblem(response, 404, 'not-found', 'No installed lineage records that house or office.')
      return
    }
    if (route === 'find') {
      sendJson(response, 200, await lineageService.find((url.searchParams.get('q') ?? '').slice(0, LINEAGE_NAME_LENGTH), worldOptions))
      return
    }
    if (route === 'book-families') {
      sendJson(response, 200, await lineageService.bookFamilies((url.searchParams.get('q') ?? '').slice(0, LINEAGE_NAME_LENGTH), worldOptions))
      return
    }
    if (route === 'book-person' && id) {
      const found = await lineageService.bookPerson(id, worldOptions)
      if (found) sendJson(response, 200, found)
      else sendProblem(response, 404, 'not-found', 'No installed book names that person.')
      return
    }
    if (route === 'kinship' && url.searchParams.get('work')) {
      sendJson(response, 200, { edges: await lineageService.workEdges(url.searchParams.get('work')) })
      return
    }
    sendProblem(response, 404, 'not-found', 'The requested lineage route does not exist.')
  } catch (error) {
    respondServiceError(response, error)
  }
}

async function handleCatalogsApi(request, response, url) {
  const parts = url.pathname.split('/').filter(Boolean)
  const sub = parts.slice(2).map(decodeRouteSegment)
  try {
    if (request.method === 'GET' && sub.length === 0) {
      sendJson(response, 200, { sources: catalogRegistry.listSources() })
      return
    }
    if (request.method === 'POST' && sub.length === 0) {
      const { offlineOnly } = await readNetworkPreferences()
      if (offlineOnly) {
        sendProblem(response, 403, 'offline-mode', 'Offline-only mode is enabled in Settings.')
        return
      }
      const body = await readJsonBody(request, validateLibraryBody)
      if (typeof body.url !== 'string' || body.url.trim().length === 0) {
        sendProblem(response, 400, 'invalid-shape', 'Enter a catalog source HTTPS URL.')
        return
      }
      const source = await catalogRegistry.addSource(body.url.trim())
      sendJson(response, 201, { source, sources: catalogRegistry.listSources() })
      return
    }
    if (request.method === 'POST' && sub.length === 1 && sub[0] === 'accept-license') {
      const body = await readJsonBody(request, validateLibraryBody)
      if (typeof body.resourceId !== 'string' || body.resourceId.trim().length === 0) {
        sendProblem(response, 400, 'invalid-shape', 'resourceId is required to record license acceptance.')
        return
      }
      const acceptance = await catalogRegistry.acceptLicense({
        resourceId: body.resourceId.trim(),
        licenseSha256: typeof body.licenseSha256 === 'string' ? body.licenseSha256.trim() : null,
      })
      sendJson(response, 200, { acceptance })
      return
    }
    if (request.method === 'POST' && sub.length === 2 && sub[1] === 'refresh') {
      const { offlineOnly } = await readNetworkPreferences()
      if (offlineOnly) {
        sendProblem(response, 403, 'offline-mode', 'Offline-only mode is enabled in Settings.')
        return
      }
      const source = await catalogRegistry.refreshSource(sub[0])
      sendJson(response, 200, { source, sources: catalogRegistry.listSources() })
      return
    }
    if (request.method === 'DELETE' && sub.length === 1) {
      const removed = await catalogRegistry.removeSource(sub[0])
      sendJson(response, 200, { ...removed, sources: catalogRegistry.listSources() })
      return
    }
    sendProblem(response, 404, 'not-found', 'The requested catalog route does not exist.')
  } catch (error) {
    respondServiceError(response, error)
  }
}

async function readBoundedRequestBuffer(request, maxBytes) {
  const declared = declaredBodyBytes(request)
  if (declared !== null && declared > maxBytes) {
    throw requestError(413, 'payload-too-large', 'Uploaded file exceeds the 50 MB limit.')
  }
  const chunks = []
  let total = 0
  for await (const chunk of request) {
    total += chunk.length
    if (total > maxBytes) {
      throw requestError(413, 'payload-too-large', 'Uploaded file exceeds the 50 MB limit.')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function parseMultipartFormData(rawBuffer, contentTypeHeader) {
  const boundaryMatch = String(contentTypeHeader ?? '').match(/boundary=(?:"([^"]+)"|([^;\s]+))/iu)
  const boundary = boundaryMatch?.[1] ?? boundaryMatch?.[2] ?? ''
  if (!boundary) {
    throw requestError(400, 'invalid-multipart', 'Multipart upload is missing its boundary parameter.')
  }
  const delimiter = Buffer.from(`--${boundary}`, 'utf8')
  const headerBreak = Buffer.from('\r\n\r\n', 'utf8')
  const parts = []
  let offset = rawBuffer.indexOf(delimiter)
  while (offset !== -1) {
    offset += delimiter.length
    // Closing delimiter `--` marks end of form.
    if (rawBuffer[offset] === 0x2d && rawBuffer[offset + 1] === 0x2d) break
    if (rawBuffer[offset] === 0x0d && rawBuffer[offset + 1] === 0x0a) offset += 2
    const nextDelimiter = rawBuffer.indexOf(delimiter, offset)
    if (nextDelimiter === -1) break
    const partSlice = rawBuffer.subarray(offset, nextDelimiter)
    const headerEnd = partSlice.indexOf(headerBreak)
    if (headerEnd === -1) {
      offset = nextDelimiter
      continue
    }
    const headerText = partSlice.subarray(0, headerEnd).toString('utf8')
    let bodySlice = partSlice.subarray(headerEnd + 4)
    if (bodySlice.length >= 2 && bodySlice[bodySlice.length - 2] === 0x0d && bodySlice[bodySlice.length - 1] === 0x0a) {
      bodySlice = bodySlice.subarray(0, bodySlice.length - 2)
    }
    const disposition = headerText.match(/^content-disposition:\s*(.+)$/imu)?.[1] ?? ''
    const nameMatch = disposition.match(/\bname="([^"]+)"/iu)
    const utf8NameMatch = disposition.match(/\bfilename\*=utf-8''([^;\s]+)/iu)
    const plainFilenameMatch = disposition.match(/\bfilename="([^"]*)"/iu)
    let filename = null
    if (utf8NameMatch) {
      try {
        filename = decodeURIComponent(utf8NameMatch[1])
      } catch {
        filename = utf8NameMatch[1]
      }
    } else if (plainFilenameMatch) {
      filename = plainFilenameMatch[1]
    }
    if (nameMatch) {
      parts.push({ name: nameMatch[1], filename, data: bodySlice })
    }
    offset = nextDelimiter
  }
  return parts
}

async function readLocalImportPayload(request, url) {
  const rawContentType = String(request.headers['content-type'] ?? '')
  const mediaType = rawContentType.toLowerCase().split(';', 1)[0].trim()

  if (mediaType === 'multipart/form-data') {
    const rawBuffer = await readBoundedRequestBuffer(request, MAX_LOCAL_IMPORT_BYTES + 512 * 1024)
    const parts = parseMultipartFormData(rawBuffer, rawContentType)
    const filePart = parts.find((part) => part.name === 'file' || part.filename)
    let metadata = {}
    const metadataPart = parts.find((part) => part.name === 'metadata')
    if (metadataPart) {
      try {
        const parsed = JSON.parse(metadataPart.data.toString('utf8'))
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) metadata = parsed
      } catch {
        throw requestError(400, 'invalid-json', 'metadata field must contain valid JSON.')
      }
    }
    for (const field of ['id', 'title', 'author', 'language', 'worldId', 'category', 'summary', 'folderPath']) {
      const part = parts.find((candidate) => candidate.name === field && !candidate.filename)
      if (part) metadata[field] = part.data.toString('utf8')
    }
    const startPart = parts.find((candidate) => candidate.name === 'startYear')
    const endPart = parts.find((candidate) => candidate.name === 'endYear')
    if (startPart && startPart.data.length > 0) {
      const startYear = Number.parseInt(startPart.data.toString('utf8'), 10)
      const endYear = endPart && endPart.data.length > 0 ? Number.parseInt(endPart.data.toString('utf8'), 10) : startYear
      if (Number.isInteger(startYear) && Number.isInteger(endYear)) {
        metadata.setting = { startYear, endYear }
      }
    }
    if (!filePart) {
      throw requestError(400, 'missing-file', 'Choose a book file or .minnexpack archive to import.')
    }
    return {
      filename: filePart.filename || url.searchParams.get('filename') || 'book.txt',
      bytes: filePart.data,
      metadata,
    }
  }

  if (mediaType === 'application/octet-stream') {
    const bytes = await readBoundedRequestBuffer(request, MAX_LOCAL_IMPORT_BYTES)
    const filename = url.searchParams.get('filename') || 'book.txt'
    const metadata = {}
    for (const field of ['id', 'title', 'author', 'language', 'worldId', 'category', 'summary']) {
      const value = url.searchParams.get(field)
      if (value !== null) metadata[field] = value
    }
    return { filename, bytes, metadata }
  }

  // application/json: supports { filename, contentBase64, metadata } or { folderPath, metadata }.
  const rawBuffer = await readBoundedRequestBuffer(request, Math.ceil(MAX_LOCAL_IMPORT_BYTES * 1.4))
  let body
  try {
    body = JSON.parse(rawBuffer.toString('utf8'))
  } catch {
    throw requestError(400, 'invalid-json', 'Request body must contain valid JSON.')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw requestError(400, 'invalid-json-shape', 'Request body must contain a JSON object.')
  }
  const metadata = body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata) ? body.metadata : {}
  if (typeof body.folderPath === 'string' && body.folderPath.trim().length > 0) {
    return { folderPath: body.folderPath.trim(), metadata }
  }
  if (typeof body.contentBase64 === 'string') {
    return {
      filename: typeof body.filename === 'string' && body.filename.trim() ? body.filename.trim() : 'book.txt',
      bytes: Buffer.from(body.contentBase64, 'base64'),
      metadata,
    }
  }
  if (typeof body.content === 'string') {
    return {
      filename: typeof body.filename === 'string' && body.filename.trim() ? body.filename.trim() : 'book.txt',
      bytes: Buffer.from(body.content, 'utf8'),
      metadata,
    }
  }
  throw requestError(400, 'missing-file', 'Provide a file upload, contentBase64, or folderPath.')
}

async function handleLocalPacksApi(request, response, url) {
  if (await handleLocalExtractionRoutes(request, response, url, {
    extractionService: localExtractionService,
    readJsonBody: (req) => readJsonBody(req, validateLibraryBody),
    sendJson,
    sendProblem,
    respondServiceError,
  })) {
    return
  }
  const parts = url.pathname.split('/').filter(Boolean)
  const sub = parts.slice(2).map(decodeRouteSegment)
  try {
    if (request.method === 'GET' && sub.length === 0) {
      sendJson(response, 200, { packs: localPacksService.list() })
      return
    }
    if (request.method === 'POST' && sub.length === 1 && sub[0] === 'preview') {
      const payload = await readLocalImportPayload(request, url)
      if (payload.folderPath) {
        sendProblem(response, 400, 'invalid-shape', 'Folder preview is not supported; pass folderPath to /api/local-packs/import directly.')
        return
      }
      const preview = localPacksService.preview(payload)
      sendJson(response, 200, { preview })
      return
    }
    if (request.method === 'POST' && sub.length === 1 && sub[0] === 'import') {
      const payload = await readLocalImportPayload(request, url)
      const result = payload.folderPath
        ? await localPacksService.importFolder(payload.folderPath, payload.metadata)
        : await localPacksService.importUpload(payload)
      sendJson(response, 201, result)
      return
    }
    if (request.method === 'DELETE' && sub.length === 1) {
      const removed = await localPacksService.remove(sub[0])
      sendJson(response, 200, removed)
      return
    }
    sendProblem(response, 404, 'not-found', 'The requested local-packs route does not exist.')
  } catch (error) {
    respondServiceError(response, error)
  }
}

async function handleCorpusApi(request, response, url) {
  if (request.method !== 'GET') {
    sendProblem(response, 405, 'method-not-allowed', 'Corpus routes only accept GET.')
    return
  }
  try {
    if (url.pathname === '/api/corpora') {
      sendJson(response, 200, { corpora: await corpusService.listCorpora() })
      return
    }
    const parts = url.pathname.split('/').filter(Boolean)
    const corpusId = decodeURIComponent(parts[2] ?? '')
    const sub = parts.slice(3).map((part) => decodeURIComponent(part))
    if (sub[0] === 'editions' && sub[2] === 'toc' && sub.length === 3) {
      sendJson(response, 200, await corpusService.tableOfContents(corpusId, sub[1]))
      return
    }
    if (sub[0] === 'passage' && sub.length === 1) {
      const editions = (url.searchParams.get('editions') ?? '').split(',').map((id) => id.trim()).filter(Boolean)
      const address = url.searchParams.get('address') ?? ''
      const range = url.searchParams.get('range') ?? undefined
      const expand = url.searchParams.get('expand') ?? undefined
      sendJson(response, 200, await corpusService.passage(corpusId, editions, address, range, expand))
      return
    }
    if (sub[0] === 'alignment' && sub.length === 1) {
      const base = url.searchParams.get('base') ?? ''
      const targets = (url.searchParams.get('targets') ?? '').split(',').map((id) => id.trim()).filter(Boolean)
      const address = url.searchParams.get('address') ?? ''
      sendJson(response, 200, { base, links: await corpusService.alignment(corpusId, base, targets, address) })
      return
    }
    if (sub[0] === 'resolve' && sub.length === 1) {
      sendJson(response, 200, await corpusService.resolve(corpusId, url.searchParams.get('query') ?? '', url.searchParams.get('work') ?? undefined))
      return
    }
    if (sub[0] === 'setting' && sub.length === 1) {
      sendJson(response, 200, await corpusService.setting(corpusId, url.searchParams.get('work') ?? undefined))
      return
    }
    sendProblem(response, 404, 'not-found', 'The requested corpus route does not exist.')
  } catch (error) {
    respondServiceError(response, error)
  }
}

async function handleLibraryApi(request, response, url) {
  const parts = url.pathname.split('/').filter(Boolean)
  const sub = parts.slice(2).map((part) => decodeURIComponent(part))
  try {
    if (request.method === 'GET' && sub.length === 0) {
      sendJson(response, 200, await libraryStore.readLibrary())
      return
    }
    if (sub[0] === 'reading-state' && sub.length === 1) {
      if (request.method === 'GET') {
        sendJson(response, 200, { readingState: await libraryStore.getReadingState() })
        return
      }
      if (request.method === 'PUT') {
        const body = await readJsonBody(request, validateLibraryBody)
        const result = await libraryStore.saveReadingState(body.readingState ?? body)
        sendJson(response, result.ok ? 200 : 400, result)
        return
      }
    }
    // Persisted atlas view (issue #18: layer visibility, time window, active route) -- mirrors
    // reading-state above exactly: same GET/PUT shape, same validate-then-save contract, same
    // 200/400 mapping of the store's { ok } result.
    if (sub[0] === 'atlas-view' && sub.length === 1) {
      if (request.method === 'GET') {
        sendJson(response, 200, { atlasViewState: await libraryStore.getAtlasViewState() })
        return
      }
      if (request.method === 'PUT') {
        const body = await readJsonBody(request, validateLibraryBody)
        const result = await libraryStore.saveAtlasViewState(body.atlasViewState ?? body)
        sendJson(response, result.ok ? 200 : 400, result)
        return
      }
    }
    // Saved layer presets (the layer studio's whole-map states) — same GET/PUT shape and
    // validate-then-save contract as atlas-view above.
    if (sub[0] === 'atlas-presets' && sub.length === 1) {
      if (request.method === 'GET') {
        sendJson(response, 200, { atlasLayerPresets: await libraryStore.getAtlasLayerPresets() })
        return
      }
      if (request.method === 'PUT') {
        const body = await readJsonBody(request, validateLibraryBody)
        const result = await libraryStore.saveAtlasLayerPresets(body.atlasLayerPresets ?? body)
        sendJson(response, result.ok ? 200 : 400, result)
        return
      }
    }
    if (sub[0] === 'lists' && sub.length === 1) {
      if (request.method === 'GET') {
        const includeArchived = url.searchParams.get('archived') === 'true'
        const summaries = await libraryStore.listLists({ includeArchived })
        // The library store reports ordering availability as a capability object but cannot
        // assess the corpus-derived orderings (it has no adapter); the domain StudyListSummary
        // contract is a string[] of the views actually deliverable here, so replace the store's
        // placeholder with the projections withListProjection can compute (see DELIVERABLE_VIEWS).
        const lists = summaries.map((summary) => ({ ...summary, availableViews: DELIVERABLE_VIEWS }))
        sendJson(response, 200, { lists })
        return
      }
      if (request.method === 'POST') {
        const body = await readJsonBody(request, validateLibraryBody)
        // A generated or live list materializes its entries from a search query; a manual
        // create-or-append writes a single reference.
        if (body.kind === 'generated' || body.kind === 'live') {
          // The client sends the raw search query it ran ({ text, filters }); the store persists
          // the fuller StudyListQuery provenance shape (predicates/ordering/sourceCoverage), so
          // normalize here rather than making every caller reconstruct it.
          const query = normalizeListQuery(body.query)
          // A generated save may carry the exact passages the reader was looking at — the
          // visible, possibly view-filtered result set, which the query alone cannot
          // reproduce. Explicit references win over re-running the search; live lists
          // always follow their query.
          let entries
          if (body.kind === 'generated' && body.references !== undefined) {
            const explicit = snapshotEntriesFromReferences(body.references, query)
            if (!explicit.ok) {
              sendProblem(response, 400, 'invalid-shape', 'references must be an array of complete passage references.')
              return
            }
            entries = explicit.entries
          } else {
            entries = await materializeQueryEntries(searchService, query)
          }
          const list = body.kind === 'generated'
            ? await libraryStore.createGeneratedList({ title: body.title ?? 'Generated list', query, entries })
            : await libraryStore.createLiveList({ title: body.title ?? 'Live list', query, entries })
          searchService.markLibraryDirty()
          sendJson(response, 201, list)
          return
        }
        const result = await libraryStore.createOrAppend({
          listId: body.listId ?? null,
          title: body.title ?? null,
          reference: body.reference,
          note: body.note ?? null,
        })
        searchService.markLibraryDirty()
        sendJson(response, 201, result)
        return
      }
    }
    if (sub[0] === 'lists' && sub.length === 2) {
      if (request.method === 'GET') {
        const ordering = url.searchParams.get('ordering') ?? 'input'
        const live = url.searchParams.get('live') === 'fresh'
        const list = await libraryStore.getList(sub[1], { ordering })
        if (!list) {
          sendProblem(response, 404, 'not-found', 'Unknown study list.')
          return
        }
        sendJson(response, 200, await withListProjection(corpusService, searchService, list, ordering, live))
        return
      }
      if (request.method === 'PUT') {
        const body = await readJsonBody(request, validateLibraryBody)
        if (typeof body.title === 'string') await libraryStore.renameList(sub[1], body.title)
        if ('note' in body) await libraryStore.setListNote(sub[1], body.note ?? null)
        if (typeof body.ordering === 'string') await libraryStore.setActiveOrdering(sub[1], body.ordering)
        if (body.archived === true) await libraryStore.archiveList(sub[1])
        if (body.archived === false) await libraryStore.restoreList(sub[1])
        searchService.markLibraryDirty()
        sendJson(response, 200, await libraryStore.getList(sub[1]))
        return
      }
      if (request.method === 'DELETE') {
        await libraryStore.deleteList(sub[1])
        searchService.markLibraryDirty()
        sendJson(response, 200, { ok: true })
        return
      }
    }
    if (sub[0] === 'lists' && sub[2] === 'freeze' && sub.length === 3 && request.method === 'POST') {
      const live = await libraryStore.getList(sub[1])
      if (!live) { sendProblem(response, 404, 'not-found', 'Unknown study list.'); return }
      const entries = await materializeQueryEntries(searchService, live.query)
      const frozen = await libraryStore.freezeList(sub[1], entries)
      searchService.markLibraryDirty()
      sendJson(response, 201, frozen)
      return
    }
    if (sub[0] === 'lists' && sub[2] === 'duplicate' && sub.length === 3 && request.method === 'POST') {
      const copy = await libraryStore.duplicateList(sub[1])
      searchService.markLibraryDirty()
      sendJson(response, 201, copy)
      return
    }
    if (sub[0] === 'lists' && sub[2] === 'entries' && sub[3] === 'order' && sub.length === 4 && request.method === 'PUT') {
      const body = await readJsonBody(request, validateLibraryBody)
      const updated = await libraryStore.reorderEntries(sub[1], Array.isArray(body.order) ? body.order : [])
      searchService.markLibraryDirty()
      sendJson(response, 200, updated)
      return
    }
    if (sub[0] === 'lists' && sub[2] === 'entries' && sub[4] === 'note-file' && sub.length === 5 && request.method === 'POST') {
      const result = await libraryStore.upgradeNoteToFile(sub[1], sub[3])
      searchService.markLibraryDirty()
      sendJson(response, 200, result)
      return
    }
    if (sub[0] === 'lists' && sub[2] === 'entries' && sub[4] === 'links' && sub.length === 5 && request.method === 'POST') {
      const body = await readJsonBody(request, validateLibraryBody)
      const result = await libraryStore.addNoteLink(sub[1], sub[3], body.reference)
      searchService.markLibraryDirty()
      sendJson(response, 200, result)
      return
    }
    if (sub[0] === 'lists' && sub[2] === 'entries' && sub.length === 4 && request.method === 'PUT') {
      const body = await readJsonBody(request, validateLibraryBody)
      if (Array.isArray(body.tags)) await libraryStore.setEntryTags(sub[1], sub[3], body.tags)
      if ('note' in body) await libraryStore.setEntryNote(sub[1], sub[3], body.note ?? null)
      searchService.markLibraryDirty()
      sendJson(response, 200, { ok: true })
      return
    }
    // User-authored atlas claims (issue #4 acceptance criterion 10): a claim always requires an
    // explicit sourceNote (enforced in libraryStore.createClaim/updateClaim, surfaced here as a
    // plain 400 invalid-shape like every other library validation failure) and is stamped
    // authoredBy: 'user', keeping it distinguishable from installed scholarly data — the
    // read-only /api/atlas routes above never serve a user claim, and this store never persists
    // any other authoredBy value. Claims are not search-indexed in this issue, so unlike the
    // list/note routes above these never call searchService.markLibraryDirty().
    if (sub[0] === 'claims' && sub.length === 1) {
      if (request.method === 'GET') {
        sendJson(response, 200, { claims: await libraryStore.listClaims() })
        return
      }
      if (request.method === 'POST') {
        const body = await readJsonBody(request, validateLibraryBody)
        const claim = await libraryStore.createClaim(body)
        sendJson(response, 201, claim)
        return
      }
    }
    if (sub[0] === 'claims' && sub.length === 2) {
      if (request.method === 'GET') {
        const claim = await libraryStore.getClaim(sub[1])
        if (!claim) {
          sendProblem(response, 404, 'not-found', 'Unknown atlas claim.')
          return
        }
        sendJson(response, 200, claim)
        return
      }
      if (request.method === 'PUT') {
        const body = await readJsonBody(request, validateLibraryBody)
        const claim = await libraryStore.updateClaim(sub[1], body)
        sendJson(response, 200, claim)
        return
      }
      if (request.method === 'DELETE') {
        await libraryStore.deleteClaim(sub[1])
        sendJson(response, 200, { ok: true })
        return
      }
    }
    // Atlas preferences select a preferred interpretation for a target (keyed by targetId, not
    // by claim id — the same target can have several competing claims) without ever deleting
    // the alternatives; DELETE is the undo, clearing only that target's preference and leaving
    // every claim (preferred or not) untouched.
    if (sub[0] === 'atlas-preferences' && sub.length === 1) {
      if (request.method === 'GET') {
        sendJson(response, 200, { preferences: await libraryStore.getAtlasPreferences() })
        return
      }
      if (request.method === 'PUT') {
        const body = await readJsonBody(request, validateLibraryBody)
        const preference = await libraryStore.setAtlasPreference(body.targetId, body.preferredClaimId)
        sendJson(response, 200, preference)
        return
      }
    }
    if (sub[0] === 'atlas-preferences' && sub.length === 2 && request.method === 'DELETE') {
      await libraryStore.clearAtlasPreference(sub[1])
      sendJson(response, 200, { ok: true })
      return
    }
    if (sub[0] === 'notes' && sub.length === 2) {
      if (request.method === 'GET') {
        sendJson(response, 200, await libraryStore.getNote(sub[1]))
        return
      }
      if (request.method === 'PUT') {
        const body = await readJsonBody(request, validateLibraryBody)
        const result = await libraryStore.putNote(sub[1], typeof body.markdown === 'string' ? body.markdown : '', { baseUpdatedAt: body.baseUpdatedAt })
        if (result && result.ok === false && result.code === 'version-conflict') {
          sendJson(response, 409, result)
          return
        }
        searchService.markLibraryDirty()
        sendJson(response, 200, result)
        return
      }
    }
    sendProblem(response, 404, 'not-found', 'The requested library route does not exist.')
  } catch (error) {
    respondServiceError(response, error)
  }
}

async function handleSearchApi(request, response, url) {
  try {
    if (request.method === 'GET' && url.pathname === '/api/search') {
      const result = await searchService.search({
        q: url.searchParams.get('q') ?? '',
        corpus: url.searchParams.get('corpus') ?? undefined,
        edition: url.searchParams.get('edition') ?? undefined,
        kind: url.searchParams.get('kind') ?? undefined,
        book: url.searchParams.get('book') ?? undefined,
        archived: url.searchParams.get('archived') === 'true',
        offset: Number(url.searchParams.get('offset') ?? 0),
        // Set actions ("Add 1,042 passages to a note", "Show on map") page in chunks of up to
        // 500, the capture and journey caps.
        limit: Math.min(500, Number(url.searchParams.get('limit') ?? 20)),
      })
      sendJson(response, 200, result)
      return
    }
    if (request.method === 'GET' && url.pathname === '/api/search/suggest') {
      const result = await searchService.suggest(url.searchParams.get('q') ?? '')
      sendJson(response, 200, result)
      return
    }
    if (request.method === 'GET' && url.pathname === '/api/search/status') {
      sendJson(response, 200, await searchService.status())
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/search/index/rebuild') {
      sendJson(response, 200, await searchService.rebuild())
      return
    }
    // The results page's Try again for the world map: the next search reads the map's names
    // again at once instead of waiting out the pause after a failed read.
    if (request.method === 'POST' && url.pathname === '/api/search/map/retry') {
      searchService.markMapDirty()
      sendJson(response, 202, { mapStatus: 'building' })
      return
    }
    sendProblem(response, 404, 'not-found', 'The requested search route does not exist.')
  } catch (error) {
    respondServiceError(response, error)
  }
}

async function handleBackgroundMapApi(request, response, url) {
  try {
    const sub = url.pathname.replace(/^\/api\/map-backgrounds\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)
    if (request.method === 'GET' && (sub.length === 0 || (sub[0] === 'catalog' && sub.length === 1))) {
      sendJson(response, 200, await backgroundMapService.catalog())
      return
    }
    if (request.method === 'GET' && sub[0] === 'packs' && sub.length === 1) {
      sendJson(response, 200, { packs: backgroundMapService.listPacks() })
      return
    }
    if (request.method === 'GET' && sub[0] === 'tiles' && sub.length === 5) {
      try {
        const tile = await backgroundMapService.openTile(sub[1], {
          z: Number(sub[2]),
          x: Number(sub[3]),
          y: Number(sub[4]),
          date: url.searchParams.get('date') || undefined,
        })
        streamBackgroundMapTile(response, tile)
      } catch (error) {
        if (error?.mapBackgroundFailure?.code === 'map-source-unavailable') {
          const { offlineOnly, onlineMapTiles } = await readNetworkPreferences()
          if (offlineOnly || !onlineMapTiles) {
            sendProblem(
              response,
              403,
              'offline-mode',
              `${onlineMapDisabledMessage(offlineOnly)} Cached map tiles still work offline.`,
            )
            return
          }
        }
        throw error
      }
      return
    }
    if (request.method !== 'POST') {
      sendProblem(response, 405, 'method-not-allowed', 'That background-map route does not accept this method.')
      return
    }
    const body = await readJsonBody(request, validateBackgroundMapBody)
    if (sub[0] === 'packs' && sub.length === 1) {
      const { offlineOnly, onlineMapTiles } = await readNetworkPreferences()
      if (offlineOnly || !onlineMapTiles) {
        sendProblem(response, 403, 'offline-mode', onlineMapDisabledMessage(offlineOnly))
        return
      }
      sendJson(response, 202, await backgroundMapService.createPack(body))
      return
    }
    if (sub[0] === 'packs' && sub.length === 3) {
      if (sub[2] === 'pause') sendJson(response, 200, await backgroundMapService.pausePack(sub[1]))
      else if (sub[2] === 'resume') {
        const { offlineOnly, onlineMapTiles } = await readNetworkPreferences()
        if (offlineOnly || !onlineMapTiles) {
          sendProblem(response, 403, 'offline-mode', onlineMapDisabledMessage(offlineOnly))
          return
        }
        sendJson(response, 202, await backgroundMapService.resumePack(sub[1]))
      } else if (sub[2] === 'remove') sendJson(response, 200, await backgroundMapService.removePack(sub[1]))
      else sendProblem(response, 404, 'not-found', 'That offline map operation does not exist.')
      return
    }
    sendProblem(response, 404, 'not-found', 'The requested background-map route does not exist.')
  } catch (error) {
    if (error?.mapBackgroundFailure) {
      sendProblem(response, error.mapBackgroundFailure.status, error.mapBackgroundFailure.code, error.mapBackgroundFailure.message)
      return
    }
    respondServiceError(response, error)
  }
}

async function handleAtlasApi(request, response, url) {
  try {
    if (request.method !== 'GET') {
      sendProblem(response, 405, 'method-not-allowed', 'The atlas API is read-only; user claims use /api/library/claims.')
      return
    }
    const sub = url.pathname.replace(/^\/api\/atlas\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)
    if (sub[0] === 'world') {
      await handleWorldAtlasApi(request, response, url, sub.slice(1))
      return
    }
    if (sub.length === 0 || sub[0] === 'status') {
      sendJson(response, 200, await atlasService.installedStatus())
      return
    }
    if (sub[0] === 'time-domain' && sub.length === 1) {
      sendJson(response, 200, await atlasService.timeDomain())
      return
    }
    if (sub[0] === 'ancient-places' && sub.length === 1) {
      // Where and when the installed ancient places can be seen together, for the Library's
      // Show on atlas; null when the gazetteer is not installed.
      sendJson(response, 200, { extent: await atlasService.ancientPlacesExtent() })
      return
    }
    if (sub[0] === 'base-layers' && sub.length === 1) {
      sendJson(response, 200, { layers: await atlasService.baseLayers() })
      return
    }
    if (sub[0] === 'ohm') {
      if (sub[1] === 'status' && sub.length === 2) {
        sendJson(response, 200, await ohmTilesService.status())
        return
      }
      if (sub[1] === 'tiles' && sub.length === 5) {
        const coord = parseOhmTileCoordinate(sub[2], sub[3], sub[4])
        if (!coord) {
          sendProblem(response, 400, 'invalid-shape', 'OpenHistoricalMap tile coordinates must be valid integer z/x/y values.')
          return
        }
        const tile = await ohmTilesService.getTile(coord.z, coord.x, coord.y, {
          acceptEncoding: request.headers['accept-encoding'],
        })
        if (tile.status === 'not-installed') {
          sendProblem(response, 404, 'not-installed', 'The offline OpenHistoricalMap pack is not installed on this device.')
          return
        }
        writeOhmTileResponse(response, tile)
        return
      }
      sendProblem(response, 404, 'not-found', 'The requested OpenHistoricalMap route does not exist.')
      return
    }
    if (sub[0] === 'live-layer' && sub.length === 1) {
      const ohmStatus = await ohmTilesService.status()
      if (ohmStatus.offlinePack) {
        sendJson(response, 200, {
          status: 'online',
          mode: 'offline',
          tileTemplate: ohmStatus.offlinePack.tileTemplate,
          minZoom: ohmStatus.offlinePack.minZoom,
          maxZoom: ohmStatus.offlinePack.maxZoom,
          offlinePack: ohmStatus.offlinePack,
          boundariesInstalled: ohmStatus.boundariesInstalled,
          attribution: OHM_OFFLINE_ATTRIBUTION,
        })
        return
      }
      const { offlineOnly, onlineMapTiles } = await readNetworkPreferences()
      if (offlineOnly || !onlineMapTiles) {
        sendJson(response, 200, {
          status: 'unavailable',
          mode: 'online',
          offlinePack: null,
          boundariesInstalled: ohmStatus.boundariesInstalled,
          attribution: 'OpenHistoricalMap contributors',
          unavailableReason: onlineMapDisabledMessage(offlineOnly),
        })
        return
      }
      const live = await atlasService.liveLayer()
      sendJson(response, 200, {
        ...live,
        mode: 'online',
        offlinePack: null,
        boundariesInstalled: ohmStatus.boundariesInstalled,
      })
      return
    }
    if (sub[0] === 'places' && sub.length === 1) {
      const corpus = url.searchParams.get('corpus') ?? ''
      const address = url.searchParams.get('address') ?? ''
      if (!corpus || !address) { sendProblem(response, 400, 'invalid-shape', 'places requires corpus and address query parameters.'); return }
      sendJson(response, 200, { places: await atlasService.placesForReference(corpus, address) })
      return
    }
    if (sub[0] === 'entity-places' && sub.length === 1) {
      const entityId = url.searchParams.get('id') ?? ''
      if (!entityId) { sendProblem(response, 400, 'invalid-shape', 'entity-places requires an id query parameter.'); return }
      sendJson(response, 200, { places: await atlasService.placesForEntity(entityId) })
      return
    }
    if (sub[0] === 'entity-journey' && sub.length === 1) {
      const entityId = url.searchParams.get('id') ?? ''
      if (!entityId) { sendProblem(response, 400, 'invalid-shape', 'entity-journey requires an id query parameter.'); return }
      const includeParatext = url.searchParams.get('includeParatext') === '1' || url.searchParams.get('includeParatext') === 'true'
      const journey = await entityJourneyService.entityJourney(entityId, { includeParatext })
      if (!journey) { sendProblem(response, 404, 'not-found', 'No installed graph entity has that id.'); return }
      sendJson(response, 200, journey)
      return
    }
    if (sub[0] === 'context-places' && sub.length === 1) {
      // Every located corpus place in one compact list (the atlas's dimmed context layer).
      sendJson(response, 200, { places: await atlasService.allPlaces() })
      return
    }
    sendProblem(response, 404, 'not-found', 'The requested atlas route does not exist.')
  } catch (error) {
    respondServiceError(response, error)
  }
}

// The worldwide atlas API. Read-only and namespaced under /api/atlas/world/;
// scene and search requests are cancellable, so a client that scrubs the
// timeline quickly never queues stale work behind fresh work.
async function handleWorldAtlasApi(request, response, url, sub) {
  try {
    if (url.search.length > 2_048) {
      sendProblem(response, 414, 'invalid-shape', 'The atlas request query is too long.')
      return
    }
    const abort = new AbortController()
    request.once('close', () => {
      if (!response.writableEnded) abort.abort()
    })

    if (sub[0] === 'map-art') {
      await handleWorldMapArtApi(response, url, sub.slice(1))
      return
    }
    if (sub[0] === 'settlement-art') {
      await handleWorldSettlementArtApi(request, response, url, sub.slice(1), abort.signal)
      return
    }

    if (sub.length === 0 || (sub[0] === 'status' && sub.length === 1)) {
      sendJson(response, 200, await worldAtlasService.status())
      return
    }
    if (sub[0] === 'meta' && sub.length === 1) {
      sendJson(response, 200, await worldAtlasService.meta())
      return
    }
    if (sub[0] === 'basemap' && sub.length === 1) {
      const collection = await worldAtlasService.basemap()
      const body = Buffer.from(JSON.stringify(collection))
      sendBufferedResponse(request, response, 200, body, 'application/geo+json; charset=utf-8', {
        'cache-control': 'private, max-age=86400',
      })
      return
    }
    if (sub[0] === 'physical' && sub.length === 1) {
      // The parchment ground's land, coastline, and water features from the installed
      // Natural Earth layers; an honest empty payload when the historical-map resource
      // is not installed.
      const physical = await atlasService.worldPhysical()
      const body = Buffer.from(JSON.stringify(physical))
      sendBufferedResponse(request, response, 200, body, 'application/json; charset=utf-8', {
        'cache-control': 'private, max-age=86400',
      })
      return
    }
    if (sub[0] === 'sea' && sub.length === 1) {
      // Where the open sea's tiles are (or that the map ground is not installed), from the
      // installed manifest alone, so the map paints the sea from its first frames.
      sendJson(response, 200, await atlasService.worldSea())
      return
    }
    if (sub[0] === 'sea' && sub.length === 4 && sub[3].endsWith('.pbf')) {
      // The open sea cut from the installed land, painted over historical fills so they
      // end at the drawn coast. Timeless: the URL carries the installed version.
      const body = Buffer.from(await atlasService.worldSeaTile(sub[1], sub[2], sub[3].slice(0, -'.pbf'.length)))
      sendBufferedResponse(request, response, 200, body, 'application/vnd.mapbox-vector-tile', {
        'cache-control': 'private, max-age=86400',
      })
      return
    }
    if (sub[0] === 'scene' && sub.length === 1) {
      sendJson(response, 200, await worldAtlasService.scene(url.searchParams, { signal: abort.signal }))
      return
    }
    if (sub[0] === 'tiles' && sub.length === 5 && sub[4].endsWith('.pbf')) {
      const y = sub[4].slice(0, -'.pbf'.length)
      const bytes = await worldAtlasService.tile(sub[1], sub[2], sub[3], y, url.searchParams, { signal: abort.signal })
      const body = Buffer.from(bytes)
      sendBufferedResponse(request, response, 200, body, 'application/vnd.mapbox-vector-tile', {
        'cache-control': 'private, max-age=120',
      })
      return
    }
    if (sub[0] === 'counts' && sub.length === 1) {
      sendJson(response, 200, await worldAtlasService.counts(url.searchParams, { signal: abort.signal }))
      return
    }
    if (sub[0] === 'search' && sub.length === 1) {
      sendJson(response, 200, await worldAtlasService.search(url.searchParams, { signal: abort.signal }))
      return
    }
    if (sub[0] === 'realm-at' && sub.length === 1) {
      sendJson(response, 200, await worldAtlasService.realmAt(url.searchParams, { signal: abort.signal }))
      return
    }
    if (sub[0] === 'features' && sub[1] === 'at' && sub.length === 2) {
      sendJson(response, 200, await worldAtlasService.biomeAt(url.searchParams, { signal: abort.signal }))
      return
    }
    if (sub[0] === 'features' && sub.length === 2) {
      sendJson(response, 200, await worldAtlasService.feature(sub[1], url.searchParams, { signal: abort.signal }))
      return
    }
    if (sub[0] === 'glyphs' && sub.length === 3 && sub[2].endsWith('.pbf')) {
      const range = sub[2].slice(0, -'.pbf'.length)
      const glyphs = await worldAtlasService.openGlyphRange(sub[1], range)
      if (!glyphs) {
        // A range the installed lettering does not include: an empty set of glyphs (a valid,
        // empty protobuf), never cached, so a later lettering pack that adds it is used.
        response.statusCode = 200
        response.setHeader('content-type', 'application/x-protobuf')
        response.setHeader('content-length', 0)
        response.setHeader('cache-control', 'no-cache')
        response.end()
        return
      }
      await streamWorldAtlasAsset(response, glyphs, 'application/x-protobuf')
      return
    }
    sendProblem(response, 404, 'not-found', 'The requested atlas route does not exist.')
  } catch (error) {
    if (error?.worldAtlasFailure) {
      const code = error.worldAtlasFailure.code
      if (code === 'cancelled' || code === 'superseded') {
        sendProblem(response, 409, 'request-superseded', 'A newer atlas request replaced this one.')
        return
      }
      if (code === 'tile-too-large') {
        sendProblem(response, 413, code, 'This map tile is larger than the allowed size.')
        return
      }
      sendProblem(response, 500, code, 'The map could not complete this request.')
      return
    }
    respondServiceError(response, error)
  }
}

async function handleWorldMapArtApi(response, url, sub) {
  if (sub[0] === 'meta' && sub.length === 1) {
    sendJson(response, 200, await worldMapArtService.meta(url.searchParams))
    return
  }
  if (sub[0] === 'tiles' && sub.length === 4 && sub[3].endsWith('.pbf')) {
    const y = sub[3].slice(0, -'.pbf'.length)
    const body = Buffer.from(await worldMapArtService.vectorTile(sub[1], sub[2], y, url.searchParams))
    sendMapArtPayload(response, body, 'application/vnd.mapbox-vector-tile')
    return
  }
  if (sub[0] === 'rasters' && sub.length === 5 && sub[4].endsWith('.png')) {
    const y = sub[4].slice(0, -'.png'.length)
    const body = Buffer.from(await worldMapArtService.rasterTile(sub[1], sub[2], sub[3], y, url.searchParams))
    sendMapArtPayload(response, body, 'image/png')
    return
  }
  if (sub[0] === 'sprites' && sub.length === 2) {
    const match = sub[1].match(/^(.+)\.(json|png)$/u)
    if (match) {
      const body = Buffer.from(await worldMapArtService.sprite(match[1], match[2]))
      sendMapArtPayload(response, body, match[2] === 'json' ? 'application/json; charset=utf-8' : 'image/png')
      return
    }
  }
  sendProblem(response, 404, 'not-found', 'The requested map art route does not exist.')
}

async function handleWorldSettlementArtApi(request, response, url, sub, signal) {
  if (sub[0] === 'meta' && sub.length === 1) {
    sendJson(response, 200, await worldSettlementArtService.meta())
    return
  }
  if (sub[0] === 'portrait' && sub.length === 1) {
    sendJson(response, 200, await worldSettlementArtService.portrait(url.searchParams, { signal }))
    return
  }
  if (sub[0] === 'images' && sub.length === 4) {
    const image = await worldSettlementArtService.image(sub[1], sub[2], sub[3])
    // The address names the pack build, so the bytes behind it never change.
    const etag = `"sha256-${image.sha256}"`
    response.setHeader('etag', etag)
    response.setHeader('cache-control', 'private, max-age=31536000, immutable')
    if (request.headers['if-none-match'] === etag) {
      response.statusCode = 304
      response.end()
      return
    }
    response.statusCode = 200
    response.setHeader('content-type', image.contentType)
    response.setHeader('content-length', image.byteCount)
    response.end(image.bytes)
    return
  }
  sendProblem(response, 404, 'not-found', 'The requested city and settlement art route does not exist.')
}

function sendMapArtPayload(response, body, contentTypeValue) {
  sendBufferedResponse(responseRequests.get(response), response, 200, body, contentTypeValue, {
    'cache-control': 'private, max-age=120',
  })
}

async function streamWorldAtlasAsset(response, asset, contentTypeValue) {
  const { handle, size } = asset
  const request = responseRequests.get(response)
  if (isCompressibleContentType(contentTypeValue) && size >= COMPRESSION_MIN_BYTES && size <= 2 * 1024 * 1024) {
    try {
      const body = await handle.readFile()
      sendBufferedResponse(request, response, 200, body, contentTypeValue, {
        'cache-control': 'private, max-age=31536000, immutable',
      })
    } finally {
      await handle.close().catch(() => undefined)
    }
    return
  }
  response.statusCode = 200
  response.setHeader('content-type', contentTypeValue)
  response.setHeader('content-length', size)
  response.setHeader('cache-control', 'private, max-age=31536000, immutable')
  if (request?.method === 'HEAD') {
    await handle.close().catch(() => undefined)
    response.end()
    return
  }
  handle.createReadStream({ autoClose: true }).pipe(response)
}

// The relationship-graph API mirrors the atlas API: read-only (every node/edge it serves is
// installed data or a cited curated claim); user claims use /api/library/claims, the same widened
// claim store the atlas uses. Scopes are always bounded neighbourhoods, never a whole corpus.
async function handleGraphApi(request, response, url) {
  try {
    if (request.method !== 'GET') {
      sendProblem(response, 405, 'method-not-allowed', 'The graph API is read-only; user claims use /api/library/claims.')
      return
    }
    const sub = url.pathname.replace(/^\/api\/graph\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)
    if (sub.length === 0 || sub[0] === 'status') {
      sendJson(response, 200, await graphService.installedStatus())
      return
    }
    if (sub[0] === 'shelf' && sub.length === 1) {
      sendJson(response, 200, await graphService.shelf())
      return
    }
    if (sub[0] === 'scope' && sub.length === 1) {
      const corpus = url.searchParams.get('corpus') ?? ''
      const address = url.searchParams.get('address') ?? ''
      if (!corpus || !address) { sendProblem(response, 400, 'invalid-shape', 'scope requires corpus and address query parameters.'); return }
      sendJson(response, 200, await graphService.nodesAndEdgesForReference(corpus, address))
      return
    }
    if (sub[0] === 'node' && sub.length === 1) {
      const nodeId = url.searchParams.get('id') ?? ''
      if (!nodeId) { sendProblem(response, 400, 'invalid-shape', 'node requires an id query parameter.'); return }
      const depthRaw = url.searchParams.get('depth')
      const depth = depthRaw === null ? 1 : Math.max(1, Math.min(3, Number(depthRaw) || 1))
      sendJson(response, 200, await graphService.nodesAndEdgesForNode(nodeId, { depth }))
      return
    }
    if (sub[0] === 'entity-passages' && sub.length === 1) {
      const nodeId = url.searchParams.get('id') ?? ''
      if (!nodeId) { sendProblem(response, 400, 'invalid-shape', 'entity-passages requires an id query parameter.'); return }
      const passages = await graphService.entityPassages(nodeId)
      if (!passages) { sendProblem(response, 404, 'not-found', 'No installed graph entity has that id.'); return }
      sendJson(response, 200, passages)
      return
    }
    if (sub[0] === 'entity-cross-book' && sub.length === 1) {
      const entityId = (url.searchParams.get('id') ?? '').trim()
      if (!entityId) { sendProblem(response, 400, 'invalid-shape', 'entity-cross-book requires an id query parameter.'); return }
      sendJson(response, 200, await graphService.entityCrossBook(entityId))
      return
    }
    if (sub[0] === 'groups' && sub.length === 1) {
      const corpus = url.searchParams.get('corpus') ?? ''
      if (!corpus) { sendProblem(response, 400, 'invalid-shape', 'groups requires a corpus query parameter.'); return }
      sendJson(response, 200, { groups: await graphService.groupsForCorpus(corpus) })
      return
    }
    if (sub[0] === 'events' && sub.length === 1) {
      const corpus = url.searchParams.get('corpus') ?? ''
      if (!corpus) { sendProblem(response, 400, 'invalid-shape', 'events requires a corpus query parameter.'); return }
      sendJson(response, 200, { events: await graphService.eventsForCorpus(corpus) })
      return
    }
    if (sub[0] === 'entities-at' && sub.length === 1) {
      const corpus = url.searchParams.get('corpus') ?? ''
      const address = url.searchParams.get('address') ?? ''
      if (!corpus || !address) { sendProblem(response, 400, 'invalid-shape', 'entities-at requires corpus and address query parameters.'); return }
      sendJson(response, 200, { entities: await graphService.entitiesAtAddress(corpus, address) })
      return
    }
    if (sub[0] === 'entities' && sub.length === 1) {
      const corpus = url.searchParams.get('corpus') ?? ''
      if (!corpus) { sendProblem(response, 400, 'invalid-shape', 'entities requires a corpus query parameter.'); return }
      const query = url.searchParams.get('q') ?? ''
      const kind = url.searchParams.get('kind') || undefined
      const capRaw = url.searchParams.get('cap')
      const cap = capRaw === null ? undefined : Number(capRaw)
      if (cap !== undefined && !Number.isFinite(cap)) {
        sendProblem(response, 400, 'invalid-shape', 'entities requires cap to be a number when given.')
        return
      }
      const offsetRaw = url.searchParams.get('offset')
      const offset = offsetRaw === null ? undefined : Number(offsetRaw)
      if (offset !== undefined && !Number.isFinite(offset)) {
        sendProblem(response, 400, 'invalid-shape', 'entities requires offset to be a number when given.')
        return
      }
      sendJson(response, 200, await graphService.listEntities(corpus, { query, kind, cap, offset, work: url.searchParams.get('work') ?? undefined }))
      return
    }
    if (sub[0] === 'reference-anchors' && sub.length === 1) {
      const corpus = url.searchParams.get('corpus') ?? ''
      const refs = url.searchParams.get('refs') ?? ''
      if (!corpus || !refs) { sendProblem(response, 400, 'invalid-shape', 'reference-anchors requires corpus and refs query parameters.'); return }
      const parsed = parseAnchorRefs(refs)
      if (!parsed.ok) { sendProblem(response, 400, 'invalid-shape', parsed.message); return }
      sendJson(response, 200, { anchors: await resolveReferenceAnchors({ graphService, atlasService }, corpus, parsed.addresses) })
      return
    }
    if (sub[0] === 'entity-counts' && sub.length === 1) {
      const corpus = url.searchParams.get('corpus') ?? ''
      if (!corpus) { sendProblem(response, 400, 'invalid-shape', 'entity-counts requires a corpus query parameter.'); return }
      sendJson(response, 200, await graphService.entityCounts(corpus))
      return
    }
    sendProblem(response, 404, 'not-found', 'The requested graph route does not exist.')
  } catch (error) {
    respondServiceError(response, error)
  }
}

function declaredBodyBytes(request) {
  const parsed = Number(request.headers['content-length'])
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}

function respondOfferFileError(response, error) {
  if (error?.requestProblem) {
    sendProblem(response, error.requestProblem.status, error.requestProblem.code, error.requestProblem.message)
    return
  }
  const failureCode = error?.resourceFailure?.code ?? error?.code
  const failureMessage = error?.resourceFailure?.message ?? (error instanceof Error ? error.message : String(error))
  if (failureCode === 'not-found') {
    sendProblem(response, 404, failureCode, failureMessage)
    return
  }
  if (failureCode === 'concurrent-operation') {
    sendProblem(response, 409, failureCode, failureMessage)
    return
  }
  if (failureCode === 'permission-denied') {
    sendProblem(response, 403, failureCode, failureMessage)
    return
  }
  if (failureCode === 'incomplete' || failureCode === 'corrupt' || failureCode === 'incompatible') {
    sendProblem(response, 400, failureCode, failureMessage)
    return
  }
  sendProblem(response, 500, 'server-error', failureMessage)
}

function respondServiceError(response, error) {
  if (error?.requestProblem) {
    sendProblem(response, error.requestProblem.status, error.requestProblem.code, error.requestProblem.message)
    return
  }
  const failureCode = error?.resourceFailure?.code ?? error?.code
  const failureMessage = error?.resourceFailure?.message ?? (error instanceof Error ? error.message : String(error))
  if (failureCode === 'not-installed' || failureCode === 'unknown-corpus' || failureCode === 'unknown-edition' || failureCode === 'not-found') {
    sendProblem(response, 404, failureCode, failureMessage)
    return
  }
  if (failureCode === 'unknown-address' || failureCode === 'unparseable' || failureCode === 'invalid-shape' || failureCode === 'unsafe-path' || failureCode === 'invalid-range' || failureCode === 'highlight-too-long' || failureCode === 'unknown-highlighter' || failureCode === 'collection-too-deep') {
    sendProblem(response, 400, failureCode, failureMessage)
    return
  }
  if (failureCode === 'version-conflict' || failureCode === 'collection-has-children' || failureCode === 'highlighter-in-use') {
    sendProblem(response, 409, failureCode, failureMessage)
    return
  }
  sendProblem(response, 500, 'server-error', failureMessage)
}

function validateBackgroundMapBody(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { status: 400, code: 'invalid-json-shape', message: 'Background-map requests require a JSON object.' }
  }
  return null
}

async function readJsonBody(request, validate = validateMutationBody) {
  const chunks = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > 1_000_000) throw requestError(413, 'payload-too-large', 'Request body is too large.')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const problem = validate(body)
    if (problem) throw requestError(problem.status, problem.code, problem.message)
    return body
  } catch (error) {
    if (error?.requestProblem) throw error
    throw requestError(400, 'invalid-json', 'Request body must contain valid JSON.')
  }
}

function requestError(status, code, message) {
  const error = new Error(message)
  error.requestProblem = { status, code, message }
  return error
}

function sendJson(response, status, value) {
  const body = Buffer.from(`${JSON.stringify(value)}\n`, 'utf8')
  sendBufferedResponse(responseRequests.get(response), response, status, body, 'application/json; charset=utf-8')
}

function sendProblem(response, status, code, message) {
  if (response.headersSent) {
    response.destroy()
    return
  }
  sendJson(response, status, { error: { code, message } })
}

function parseRange(header, size) {
  const match = header?.match(/^bytes=(\d+)-(\d*)$/)
  if (!match) return null
  const start = Number(match[1])
  const end = match[2] ? Number(match[2]) : size - 1
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end >= size) return null
  return { start, end }
}

function contentType(filePath) {
  return {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.jsonl': 'application/x-ndjson; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.svg': 'image/svg+xml',
    '.xml': 'application/xml; charset=utf-8',
    '.zip': 'application/zip',
    '.gz': 'application/gzip',
    '.woff2': 'font/woff2',
  }[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}
