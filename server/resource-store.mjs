import { createHash, randomUUID } from 'node:crypto'
import { constants as fileConstants, createReadStream, createWriteStream } from 'node:fs'
import { homedir } from 'node:os'
import { lookup } from 'node:dns/promises'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import {
  copyFile,
  mkdir,
  lstat,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  statfs,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable, Transform } from 'node:stream'

import { listEditionsByResource } from './corpus/corpus-registry.mjs'
import { describeResourcePlacement } from './resource-categories.mjs'
import { findResourceDefinition, releaseResourceCatalog } from './resource-catalog.mjs'
import { WORLD_LANDMARK_CHUNKS } from './resource-catalog-landmarks.mjs'
import { ResourceValidationError, auditUsfmStructure, hashFile, validateLiveTileTemplate, validateLiveVectorService, validateResource } from './validators.mjs'
import { validateLandmarkSnapshot } from './atlas/world/wikidata-landmark-pipeline.mjs'
import { MANIFEST_FILE, packDigest } from '@tjalve/minnex-packs'
import { NAME_PACK_ASSET_ID, NAME_PACK_LISTS, namesStatus } from './corpus/work-names.mjs'
import { PACK_DIRECTORY_PREFIX, LOCAL_PACK_DIRECTORY_PREFIX, packManifest, publishResourcePack, removeResourcePack, restoreResourcePack } from './resource-packs.mjs'
import { publicLicenseInfo } from './catalog/catalog-registry.mjs'
import { isSafePackRelativePath } from './contracts/validate-study-artifact.mjs'

const resourceStatuses = new Set(['available', 'queued', 'downloading', 'paused', 'verifying', 'activating', 'indexing', 'installed', 'update-available', 'removing', 'error', 'unchecked', 'checking', 'online', 'unavailable'])
const resourcePhases = new Set(['idle', 'queued', 'downloading', 'preparing', 'indexing', 'ready', 'paused', 'removing', 'checking', 'error'])

// Statuses whose staged attempt directory must survive an orphan sweep on restart: the
// resumable ones (paused/error) and the in-flight ones that restart converts into a
// resumable paused state (queued/downloading/verifying/activating).
const RESUMABLE_ATTEMPT_STATUSES = ['paused', 'error', 'queued', 'downloading', 'verifying', 'activating']

// Validator kinds whose newer publisher snapshot can be safely restaged locally: the
// structural USFM audit derives its expected counts from the downloaded bytes themselves,
// so a changed publisher file can be downloaded, validated for structural soundness, shown
// to the user with exact byte/hash evidence, and adopted as the new local pin. Every other
// validator kind checks against hand-reviewed fixtures, so its update needs a reviewed
// catalog release instead.
const RESTAGEABLE_VALIDATOR_KINDS = new Set(['usfm', 'usfm-structural', 'wikidata-landmark-pack'])

// Failures that let an exactly pinned asset fall back to its next reviewed mirror or shipped
// reviewed copy: the source could not be reached, asked a person to finish its own browser check,
// or tried to redirect to an unapproved host (rejected before following, e.g. a maintenance status
// page or CDN migration).
const MIRROR_FALLBACK_CODES = new Set(['source-unreachable', 'publisher-human-check'])

function canFallbackToReviewedAlternative(failure) {
  return MIRROR_FALLBACK_CODES.has(failure.code)
    || (failure.code === 'incompatible' && typeof failure.details?.location === 'string')
}

const RETIRED_WORLD_ATLAS_SOURCE_VERSION = '2026-08-01 pinned worldwide sources'
export const RETIRED_WORLD_ATLAS_ASSETS = Object.freeze([
  { id: 'map-1400-bce', kind: 'download', name: 'B017-1400.PNG', bytes: 476_240, sha256: '0b63ff679394d16a94bb34b7c52f25f2d33adc7bf70a14822264d5c10fa30632' },
  { id: 'map-500-bce', kind: 'download', name: 'B038-500.PNG', bytes: 489_856, sha256: 'b6573fa2910d90f495cbe684053322f3d532b465ff7671841d519e0bc2f0ec90' },
  { id: 'map-323-bce', kind: 'download', name: 'B049-323.PNG', bytes: 497_535, sha256: 'd787a7077e1c900ed9167bd8871340f33846a57ed6af2980fe8ff42e4ac67db4' },
  { id: 'map-117-ce', kind: 'download', name: 'C016-117.PNG', bytes: 493_744, sha256: 'aabf26b859f19eb7741fd4f47b2f169dbabd2192f4f802aad4dceb297f392283' },
  { id: 'map-1440-ce', kind: 'download', name: 'C219-1440.PNG', bytes: 531_655, sha256: 'cd60a4096f5b062bbb488b9141637bbcfdcf7f6a756734e7faa26f684feb0e8b' },
].map(Object.freeze))

function compactDownloadAsset({ id, kind, name }) {
  return { id, kind, name }
}

function matchesAssetContract(actual, expected) {
  return Array.isArray(actual)
    && actual.length === expected.length
    && actual.every((asset, index) => (
      asset?.id === expected[index].id
      && asset.kind === expected[index].kind
      && asset.name === expected[index].name
    ))
}

function retiredAssetsFor(resource, sourceVersion) {
  return resource.id === 'world-history-atlas' && sourceVersion === RETIRED_WORLD_ATLAS_SOURCE_VERSION
    ? RETIRED_WORLD_ATLAS_ASSETS
    : []
}

const HISTORICAL_MAP_10M_COAST_IDS = new Set(['land-10m', 'minor-islands-10m', 'coastline-10m'])
const HISTORICAL_MAP_NAMED_WATER_IDS = new Set(['marine', 'lakes-10m'])
const WORLD_ATLAS_10M_COUNTRY_IDS = new Set(['countries-10m'])

// Classifies reviewed predecessor asset sets so previously installed packs remain valid and
// servable on launch while Library -> Updates offers a clean 1-click upgrade to the new assets:
//   - historical-map: 9-asset copy (with marine + lakes-10m, without 10m land/islands/coastline)
//     and 7-asset original copy (without named water or 10m coasts).
//   - world-history-atlas: 14-asset copy (1:110m countries, without countries-10m), including
//     locally pinned copies whose sourceVersion carries a pinOverride date.
//   - chaptered-prose books: earlier edition without its names pack.
function predecessorDownloadAssetSets(resource, currentAssets, sourceVersion) {
  const candidates = []
  const pushFiltered = (excluded) => {
    const predecessor = currentAssets.filter((asset) => !excluded.has(asset.id))
    if (predecessor.length > 0 && predecessor.length < currentAssets.length) candidates.push(predecessor)
  }
  if (resource.id === 'historical-map') {
    pushFiltered(HISTORICAL_MAP_10M_COAST_IDS)
    pushFiltered(new Set([...HISTORICAL_MAP_NAMED_WATER_IDS, ...HISTORICAL_MAP_10M_COAST_IDS]))
    pushFiltered(HISTORICAL_MAP_NAMED_WATER_IDS)
    return candidates
  }
  if (resource.id === 'world-history-atlas') {
    pushFiltered(WORLD_ATLAS_10M_COUNTRY_IDS)
    return candidates
  }
  if (resource.validator?.kind === 'chaptered-prose' && resource.validator.names && sourceVersion !== resource.publishedVersion) {
    pushFiltered(new Set([NAME_PACK_ASSET_ID]))
    return candidates
  }
  return candidates
}

function pinOverrideMissingCatalogAssets(resource, state) {
  if (!state?.pinOverride || resource.delivery === 'live') return false
  const pinnedAssets = state.pinOverride.assets ?? {}
  return resource.assets.some((asset) => asset.kind === 'download' && !(asset.id in pinnedAssets))
}

/**
 * The contract an installed copy is proven against on every start. It is the catalog's, except for a copy of an
 * earlier version of a book with a names pack: a copy installed before the book had a pack is proven without it,
 * and a copy installed with an earlier build of the pack is proven against the pack bytes and counts it recorded
 * when it was validated and activated. The text is held to the catalog either way, and the pack is still read in
 * full and checked against the text it marks. The newer version is offered as the update.
 */
const LINEAGE_PACK_NAME_RE = /^wikidata-lineage-\d{4}-\d{2}-\d{2}\.json\.gz$/u
const REALMS_PACK_NAME_RE = /^wikidata-realms-\d{4}-\d{2}-\d{2}\.json$/u

function isPredecessorLineageContract(resource, manifestAssets, sourceVersion) {
  if (resource.validator?.kind !== 'lineage' || sourceVersion === resource.publishedVersion) return false
  if (!Array.isArray(manifestAssets) || manifestAssets.length !== 1) return false
  const currentDownload = resource.assets.filter((asset) => asset.kind === 'download')
  if (currentDownload.length !== 1) return false
  const installed = manifestAssets[0]
  return (
    installed?.id === currentDownload[0].id
    && installed.kind === 'download'
    && typeof installed.name === 'string'
    && LINEAGE_PACK_NAME_RE.test(installed.name)
  )
}

function isPredecessorRealmsContract(resource, manifestAssets, sourceVersion) {
  if (resource.validator?.kind !== 'wikidata-realms' || sourceVersion === resource.publishedVersion) return false
  if (!Array.isArray(manifestAssets) || manifestAssets.length !== 1) return false
  const currentDownload = resource.assets.filter((asset) => asset.kind === 'download')
  if (currentDownload.length !== 1) return false
  const installed = manifestAssets[0]
  return (
    installed?.id === currentDownload[0].id
    && installed.kind === 'download'
    && typeof installed.name === 'string'
    && REALMS_PACK_NAME_RE.test(installed.name)
  )
}

export function installedVerificationResource(resource, contract, manifest, integrityByAsset) {
  const installedIds = new Set(contract.installedAssets.map((asset) => asset.id))
  if (contract.realmsPredecessorMatch) {
    const installedAsset = contract.installedAssets[0]
    const recordedIntegrity = integrityByAsset.get(installedAsset.id)
    const scope = manifest.validation?.scope
    if (!recordedIntegrity || !Number.isSafeInteger(scope?.entities)) {
      return resource
    }
    return {
      ...resource,
      assets: resource.assets.map((asset) => (
        asset.id === installedAsset.id
          ? { ...asset, name: installedAsset.name, bytes: recordedIntegrity.bytes, sha256: recordedIntegrity.sha256 }
          : asset
      )),
      validator: {
        ...resource.validator,
        expectedEntities: scope.entities,
      },
    }
  }
  if (contract.lineagePredecessorMatch) {
    const installedAsset = contract.installedAssets[0]
    const recordedIntegrity = integrityByAsset.get(installedAsset.id)
    const scope = manifest.validation?.scope
    if (
      !recordedIntegrity
      || !Number.isSafeInteger(scope?.people)
      || !Number.isSafeInteger(scope?.tenures)
      || !Number.isSafeInteger(scope?.edges)
    ) {
      return resource
    }
    return {
      ...resource,
      assets: resource.assets.map((asset) => (
        asset.id === installedAsset.id
          ? { ...asset, name: installedAsset.name, bytes: recordedIntegrity.bytes, sha256: recordedIntegrity.sha256 }
          : asset
      )),
      validator: {
        ...resource.validator,
        people: scope.people,
        tenures: scope.tenures,
        edges: scope.edges,
      },
    }
  }
  if (contract.predecessorMatch) {
    const assets = resource.assets.filter((asset) => installedIds.has(asset.id))
    let validator = resource.validator
    if (validator?.kind === 'historical-map' && Array.isArray(validator.naturalEarth10mLayers)) {
      const present10m = validator.naturalEarth10mLayers.filter((layerId) => installedIds.has(layerId))
      validator = { ...validator, naturalEarth10mLayers: present10m }
    }
    if (validator?.kind === 'world-history-atlas' && !installedIds.has('countries-10m') && validator.expectedCountries10m !== undefined) {
      const { expectedCountries10m: _expectedCountries10m, ...restValidator } = validator
      validator = restValidator
    }
    if (validator?.names && !installedIds.has(NAME_PACK_ASSET_ID)) {
      const { names: _names, ...restValidator } = validator
      validator = restValidator
    }
    return { ...resource, assets, validator }
  }
  const pinned = resource.validator?.kind === 'chaptered-prose' ? resource.validator.names : null
  const installed = integrityByAsset.get(NAME_PACK_ASSET_ID)
  const recorded = manifest.validation?.scope?.names
  if (!pinned || !installed || !installedIds.has(NAME_PACK_ASSET_ID) || manifest.sourceVersion === resource.publishedVersion) return resource
  if (installed.sha256 === pinned.sha256 && installed.bytes === pinned.bytes) return resource
  const counts = Object.keys(NAME_PACK_LISTS).map((list) => [list, recorded?.[list]])
  if (!counts.every(([, count]) => Number.isSafeInteger(count) && count >= 0)) return resource
  return {
    ...resource,
    assets: resource.assets.map((asset) => (asset.id === NAME_PACK_ASSET_ID ? { ...asset, bytes: installed.bytes, sha256: installed.sha256 } : asset)),
    validator: { ...resource.validator, names: { bytes: installed.bytes, sha256: installed.sha256, ...Object.fromEntries(counts) } },
  }
}

export function classifyInstalledAssetContract(resource, manifestAssets, sourceVersion) {
  const currentAssets = resource.assets
    .filter((asset) => asset.kind === 'download')
    .map(compactDownloadAsset)
  const retiredAssets = retiredAssetsFor(resource, sourceVersion)
  const retiredBase = resource.id === 'world-history-atlas'
    ? currentAssets.filter((asset) => !WORLD_ATLAS_10M_COUNTRY_IDS.has(asset.id))
    : currentAssets
  const retiredContract = retiredAssets.length > 0 && retiredBase.length > 0
    ? [retiredBase[0], ...retiredAssets.map(compactDownloadAsset), ...retiredBase.slice(1)]
    : null
  const installedAssets = manifestAssets
  if (isPredecessorLineageContract(resource, installedAssets, sourceVersion)) {
    return { currentAssets, installedAssets, retiredAssets: [], usedRetiredContract: false, lineagePredecessorMatch: true }
  }
  if (isPredecessorRealmsContract(resource, installedAssets, sourceVersion)) {
    return { currentAssets, installedAssets, retiredAssets: [], usedRetiredContract: false, realmsPredecessorMatch: true }
  }
  if (matchesAssetContract(installedAssets, currentAssets)) {
    return { currentAssets, installedAssets, retiredAssets: [], usedRetiredContract: false }
  }
  const predecessors = predecessorDownloadAssetSets(resource, currentAssets, sourceVersion)
  for (const predecessor of predecessors) {
    if (matchesAssetContract(installedAssets, predecessor)) {
      return { currentAssets, installedAssets, retiredAssets: [], usedRetiredContract: false, predecessorMatch: true }
    }
  }
  if (retiredContract && matchesAssetContract(installedAssets, retiredContract)) {
    const predecessorMatch = retiredBase.length < currentAssets.length
    return { currentAssets: retiredBase, installedAssets, retiredAssets, usedRetiredContract: true, predecessorMatch }
  }
  return null
}

async function removeRetiredManagedAssets(resource, sourceVersion, directory, { requireReviewedIntegrity = true } = {}) {
  const retiredAssets = retiredAssetsFor(resource, sourceVersion)
  if (retiredAssets.length === 0) return
  const managedDirectory = resolve(directory)
  const managedPrefix = `${managedDirectory}${sep}`
  for (const asset of retiredAssets) {
    const assetPath = resolve(managedDirectory, asset.name)
    if (!assetPath.startsWith(managedPrefix)) {
      throw acquisitionError('incompatible', 'A retired atlas asset path escapes managed storage.')
    }
    let before
    try {
      before = await lstat(assetPath)
    } catch (error) {
      if (error.code === 'ENOENT') continue
      throw error
    }
    if (!before.isFile() || before.isSymbolicLink()) {
      throw acquisitionError('incompatible', `The retired ${asset.id} artifact is not a managed regular file.`)
    }
    const resolvedBefore = await realpath(assetPath)
    if (!resolvedBefore.startsWith(managedPrefix)) {
      throw acquisitionError('incompatible', `The retired ${asset.id} artifact escapes managed storage.`)
    }
    if (requireReviewedIntegrity && (before.size !== asset.bytes || await hashFile(resolvedBefore) !== asset.sha256)) continue
    const after = await lstat(assetPath)
    const resolvedAfter = await realpath(assetPath)
    if (after.dev !== before.dev || after.ino !== before.ino || resolvedAfter !== resolvedBefore) {
      throw acquisitionError('incompatible', `The retired ${asset.id} artifact changed during removal.`)
    }
    await unlink(assetPath)
  }
}

export function evidenceCompanionsForWork(workId) {
  if (typeof workId !== 'string' || workId.length === 0) return []
  return releaseResourceCatalog.filter((resource) => (
    resource.kind === 'evidence'
    && resource.work === workId
    && (resource.delivery ?? 'download') === 'download'
    && !resource.held
  ))
}

export class ResourceStore {
  constructor(rootDirectory, {
    catalogRegistry = null,
    downloadRequestTimeoutMs = 15 * 60_000,
    fetchImplementation = fetch,
    liveRequestTimeoutMs = 15_000,
    lookupImplementation = null,
    maxConcurrentAcquisitions = 2,
    packStoreRoot = null,
    reviewedSourceRoot = null,
    updateRequestTimeoutMs = 15_000,
  } = {}) {
    this.rootDirectory = rootDirectory
    this.catalogRegistry = catalogRegistry
    // The shared Memex pack store. A store without one keeps its packs beside its own state.
    this.packStoreRoot = packStoreRoot ?? join(rootDirectory, 'packs')
    this.fetch = fetchImplementation
    this.usesPinnedTransport = fetchImplementation === fetch
    this.downloadRequestTimeoutMs = downloadRequestTimeoutMs
    this.liveRequestTimeoutMs = liveRequestTimeoutMs
    this.lookup = lookupImplementation ?? (fetchImplementation === fetch
      ? lookup
      : async () => [{ address: '93.184.216.34', family: 4 }])
    this.maxConcurrentAcquisitions = maxConcurrentAcquisitions
    this.reviewedSourceRoot = reviewedSourceRoot
    this.updateRequestTimeoutMs = updateRequestTimeoutMs
    this.activeAcquisitions = 0
    this.acquisitionWaiters = []
    this.jobs = new Map()
    this.jobStartStates = new Map()
    this.acquisitionJobs = new Set()
    this.abortControllers = new Map()
    this.progressUpdates = new Map()
    this.stateWrites = new Map()
    this.inProcessLocks = new Map()
    this.compareJobs = new Map()
    this.stageJobs = new Map()
    this.acceptJobs = new Map()
    this.lifecycleHandler = null
    this.releaseHandler = null
    this.localRemoveHandler = null
  }

  /** All resources currently known to this store (official + publisher feeds + local packs). */
  catalog() {
    return this.catalogRegistry ? this.catalogRegistry.allResources() : releaseResourceCatalog
  }

  /** Resolves a resource definition dynamically across official, publisher, and local tiers. */
  findResource(resourceId) {
    return this.catalogRegistry ? this.catalogRegistry.findResource(resourceId) : findResourceDefinition(resourceId)
  }

  requireResource(resourceId) {
    const resource = this.findResource(resourceId)
    if (!resource) throw acquisitionError('not-found', `Unknown resource ${resourceId}.`)
    return resource
  }

  setLocalRemoveHandler(handler) {
    if (handler !== null && typeof handler !== 'function') {
      throw acquisitionError('incompatible', 'The local remove handler must be a function.')
    }
    this.localRemoveHandler = handler
  }

  // The application composes the resource store before the search/atlas/graph services,
  // then connects this handler once those services exist. Keeping the hook here makes
  // "ready" meaningful: validated files enter the indexing phase, downstream local data
  // is refreshed, and only then does the resource become installed/ready.
  setLifecycleHandler(handler) {
    if (handler !== null && typeof handler !== 'function') {
      throw acquisitionError('incompatible', 'The resource lifecycle handler must be a function.')
    }
    this.lifecycleHandler = handler
  }

  // Services that keep an installed file open (the engraved map keeps its SQLite pack open)
  // release it here before a removal deletes the files. Windows refuses to delete an open
  // file, so without this a confirmed removal stopped half-way. The resource is already
  // journaled as removing, so no service can reopen it in the meantime.
  setReleaseHandler(handler) {
    if (handler !== null && typeof handler !== 'function') {
      throw acquisitionError('incompatible', 'The resource release handler must be a function.')
    }
    this.releaseHandler = handler
  }

  // True while another user-initiated acquisition/update/indexing job (not a passive startup
  // revalidation) is queued or running, so the server can coalesce expensive whole-library
  // search refreshes across a multi-book batch.
  hasOtherActiveAcquisitions(excludeResourceId = null) {
    for (const id of this.acquisitionJobs) {
      if (id !== excludeResourceId) return true
    }
    return false
  }

  // Finishes work that was interrupted after the downloaded files had already been
  // checked and activated. The active files stay in place, so restarting never downloads
  // them again merely to rebuild local search data.
  async resumePendingProcessing() {
    const pending = []
    for (const resource of this.catalog()) {
      if (resource.delivery === 'live' || resource.trustTier === 'local') continue
      const state = await this.readState(resource.id)
      if (state.status !== 'indexing' || !state.processingAction) continue
      pending.push({ resource, action: state.processingAction })
    }
    for (const { resource } of pending) this.acquisitionJobs.add(resource.id)
    const results = []
    for (const { resource, action } of pending) {
      try {
        results.push(await this.finishProcessing(resource, action))
      } finally {
        this.acquisitionJobs.delete(resource.id)
      }
    }
    return results
  }

  // Recheck live services after startup. Does not run inside initialize(), which
  // must stay offline so a restart never talks to the network.
  async refreshLiveServices() {
    const checks = this.catalog()
      .filter((resource) => resource.delivery === 'live')
      .map((resource) => this.checkLiveService(resource.id).catch(() => this.readState(resource.id)))
    return Promise.all(checks)
  }

  async finishProcessing(resource, action) {
    let current = await this.readState(resource.id)
    if (current.processingAction !== action || !['indexing', 'error'].includes(current.status)) return current
    if (current.status === 'error') {
      current = await this.writeState(resource.id, {
        ...current,
        status: 'indexing',
        failure: null,
        updatedAt: new Date().toISOString(),
      })
    }

    try {
      if (this.lifecycleHandler) await this.lifecycleHandler({ action, resource })
    } catch (error) {
      const failure = normalizeFailure(error)
      return this.writeState(resource.id, {
        ...await this.readState(resource.id),
        status: 'error',
        processingAction: action,
        failure: {
          code: 'processing-failed',
          message: `Minnex Study could not finish preparing ${resource.title}.`,
          details: { cause: failure.message },
        },
        updatedAt: new Date().toISOString(),
      })
    }

    if (action === 'remove') {
      const previousInstalledAt = current.installedAt ?? current.previousInstalledAt
      return this.writeState(resource.id, {
        ...defaultState(resource.id),
        ...(previousInstalledAt ? { previousInstalledAt } : {}),
      })
    }

    const latest = await this.readState(resource.id)
    if (!latest.activeVersion || !latest.installedAt || !latest.validation) {
      return this.writeState(resource.id, {
        ...latest,
        status: 'error',
        processingAction: 'install',
        failure: {
          code: 'processing-failed',
          message: `Minnex Study could not finish preparing ${resource.title}.`,
          details: { cause: 'The prepared resource is no longer active.' },
        },
        updatedAt: new Date().toISOString(),
      })
    }
    return this.writeState(resource.id, installedState(latest, resource, latest.installedAt, latest.validation))
  }

  async initialize({ deferInstalledValidation = false, deferLifecycleProcessing = false } = {}) {
    // Validate the root's own identity (not a symlink/junction, a real directory) before
    // any managed subdirectory is created under it. `mkdir(..., { recursive: true })`'s
    // existence check follows symlinks, so without this guard a pre-planted symlink/
    // junction AT the root path would be silently accepted as "already there" and every
    // managed subdirectory below it would be created wherever the symlink points, before
    // managedDirectory's own per-subdirectory identity checks ever ran. This first mkdir
    // call only creates the root itself when nothing exists there yet (a fresh install);
    // it never follows a pre-planted link into creating anything beneath it.
    await mkdir(this.rootDirectory, { recursive: true })
    await this.verifiedRootDirectory()

    for (const directory of ['active', 'attempts', 'locks', 'state', 'versions']) {
      await mkdir(join(this.rootDirectory, directory), { recursive: true })
    }
    await Promise.all(['active', 'attempts', 'locks', 'state', 'versions'].map((directory) => this.managedDirectory(directory)))
    await Promise.all(['active', 'state'].map(async (directory) => removeManagedTemporaryFiles(await this.managedDirectory(directory))))
    await mkdir(this.packStoreRoot, { recursive: true })
    await this.movePrivateVersionsToPackStore()

    const retainedAttempts = new Set()
    for (const resource of this.catalog()) {
      if (resource.trustTier === 'local') continue
      let state = await this.readState(resource.id)
      if (isLegacyUnreadableState(state)) {
        const cause = state.failure.message.slice(LEGACY_UNREADABLE_STATE_PREFIX.length)
        state = await this.writeState(resource.id, unreadableState(resource.id, cause, { setAside: !cause.includes('could not be quarantined') }))
      }
      // Retain staged bytes for any resumable or interrupted-in-flight state. The
      // queued/downloading/verifying/activating states are converted to a resumable
      // paused state later in this loop, so their attempt directories must survive the
      // orphan sweep or "Resume to continue from the durable staged bytes" would be a lie.
      if (isUuid(state.attemptId) && RESUMABLE_ATTEMPT_STATUSES.includes(state.status)) retainedAttempts.add(`${safeSegment(resource.id)}-${state.attemptId}`)
      if (resource.delivery === 'live') {
        // A previous online/unavailable result is not current after restart.
        // Reset to unchecked so startup can check again in the background.
        if (state.status === 'online' || state.status === 'checking' || state.status === 'unavailable') {
          await this.writeState(resource.id, {
            ...state,
            status: 'unchecked',
            failure: null,
            updatedAt: new Date().toISOString(),
          })
        }
        continue
      }
      if (state.status === 'removing') {
        try {
          const active = await this.readActiveManifest(resource.id)
          // The journal is written before the active manifest is removed. A manifest that
          // points at another copy means the journal does not describe it, so nothing is
          // touched. A manifest that is already gone means the removal stopped while its
          // files were being deleted (a file still held open, for example); finishing it is
          // what the reader confirmed.
          if (active && basename(active.directory) !== state.removingDirectory) {
            throw acquisitionError('incompatible', 'The interrupted removal journal does not match the active resource manifest.')
          }
          if (active) await this.removeActiveManifest(resource.id)
          await this.removeResourceVersions(resource.id)
          await this.writeState(resource.id, {
            ...defaultState(resource.id),
            status: 'indexing',
            processingAction: 'remove',
            previousInstalledAt: state.installedAt ?? state.previousInstalledAt,
            updatedAt: new Date().toISOString(),
          })
          if (!deferLifecycleProcessing) await this.finishProcessing(resource, 'remove')
        } catch (error) {
          await this.writeState(resource.id, unfinishedRemovalState(resource.id, normalizeFailure(error).message))
        }
        continue
      }
      if (state.status === 'activating') {
        try {
          const manifest = await this.readActiveManifest(resource.id)
          const effective = resourceWithAcceptedPin(resource, state)
          if (manifest?.sourceVersion === effective.publishedVersion) {
            const validation = await this.verifyInstalledState(resource, {
              ...state,
              activeVersion: effective.publishedVersion,
            })
            await this.writeState(resource.id, processingState(state, effective, manifest.installedAt, validation, 'install'))
            if (!deferLifecycleProcessing) await this.finishProcessing(effective, 'install')
            await this.removeResourceVersions(resource.id, manifest.directory)
            continue
          }
        } catch {
          // The normal interrupted-state recovery below preserves staged bytes.
        }
      }
      // If the small state file is lost or becomes unreadable while the installed files
      // remain intact, rebuild it from those files. The full byte and content checks below
      // still run before the resource becomes usable. Catalog copy such as the title,
      // credits, or shelf description may change between app versions; it is refreshed
      // after validation instead of making an intact book look unsupported.
      let recoveredCandidate = false
      let interruptedAttempt = null
      if (!state.activeVersion && state.status === 'error') {
        const manifest = await this.readActiveManifest(resource.id).catch(() => null)
        const effective = resourceWithAcceptedPin(resource, state)
        if (matchesRecoverableEdition(resource, effective, manifest)) {
          // The errored state may still reference the failed acquisition attempt whose
          // staged bytes line 87 retained. A successful recovery supersedes that attempt
          // (its key is released below so the orphan sweep reclaims the bytes), while a
          // failed recovery restores the attempt linkage so the state stays resumable.
          interruptedAttempt = { attemptId: state.attemptId, progress: state.progress }
          state = {
            ...installedState(state, effective, manifest.installedAt ?? state.updatedAt ?? new Date().toISOString(), manifest.validation ?? null),
            activeVersion: manifest.sourceVersion,
          }
          recoveredCandidate = true
        }
      }
      // Only revalidate resources that actually have an installed active version. A
      // never-installed resource left in update-available by the reviewed-baseline drift
      // gate has no active manifest, so it must be preserved as update-available rather than
      // pushed through installed-state validation (which would report a spurious error).
      if (state.activeVersion) {
        const effective = resourceWithAcceptedPin(resource, state)
        const pinBehindCatalog = pinOverrideMissingCatalogAssets(resource, state)
        const updateTarget = pinBehindCatalog ? resource : effective
        const versionBehind = state.activeVersion !== effective.publishedVersion || pinBehindCatalog
        try {
          if (recoveredCandidate) {
            // A recovered candidate always earns its installed status through the FULL
            // verification, even under deferred startup validation -- the shallow
            // identity check plus a background audit would persist 'installed' before
            // the complete checks passed. Only a fully verified candidate is written,
            // carrying the verification's own fresh evidence rather than the manifest's.
            const validation = await this.verifyInstalledState(resource, state)
            const manifest = versionBehind ? await this.readActiveManifest(resource.id).catch(() => null) : null
            const nextState = versionBehind
              ? {
                  ...state,
                  status: 'update-available',
                  validation: validation ?? state.validation,
                  failure: null,
                  updateComparison: catalogUpdateComparison(updateTarget, manifest),
                  updatedAt: new Date().toISOString(),
                }
              : { ...state, validation: validation ?? state.validation }
            state = await this.writeState(resource.id, nextState)
            if (isUuid(interruptedAttempt?.attemptId)) {
              retainedAttempts.delete(`${safeSegment(resource.id)}-${interruptedAttempt.attemptId}`)
            }
          } else if (deferInstalledValidation && state.status !== 'indexing') {
            await this.verifyInstalledState(resource, state, { deep: false })
            const needsCatalogUpdate = versionBehind && (
              state.status === 'installed'
              || (state.status === 'update-available' && !state.updateComparison?.staged && state.updateComparison?.publishedVersion !== updateTarget.publishedVersion)
            )
            const manifest = needsCatalogUpdate ? await this.readActiveManifest(resource.id).catch(() => null) : null
            // Expose an honest revalidating marker so the API/UI can tell that this
            // installed resource passed only the cheap identity check and is still being
            // deep-audited in the background, rather than presenting it as fully verified.
            state = await this.writeState(resource.id, needsCatalogUpdate
              ? {
                  ...state,
                  status: 'update-available',
                  revalidating: true,
                  failure: null,
                  updateComparison: catalogUpdateComparison(updateTarget, manifest),
                  updatedAt: new Date().toISOString(),
                }
              : { ...state, revalidating: true, updatedAt: new Date().toISOString() })
            this.scheduleInstalledValidation(resource, state)
          } else {
            const validation = await this.verifyInstalledState(resource, state)
            const needsCatalogUpdate = versionBehind && (
              state.status === 'installed'
              || (state.status === 'update-available' && !state.updateComparison?.staged && state.updateComparison?.publishedVersion !== updateTarget.publishedVersion)
            )
            if (needsCatalogUpdate) {
              const manifest = await this.readActiveManifest(resource.id).catch(() => null)
              state = await this.writeState(resource.id, {
                ...state,
                status: 'update-available',
                validation,
                failure: null,
                updateComparison: catalogUpdateComparison(updateTarget, manifest),
                updatedAt: new Date().toISOString(),
              })
            } else if (JSON.stringify(state.validation) !== JSON.stringify(validation)) {
              state = await this.writeState(resource.id, { ...state, validation, updatedAt: new Date().toISOString() })
            }
          }
        } catch (error) {
          const failure = normalizeFailure(error)
          await this.writeState(resource.id, {
            ...state,
            status: 'error',
            activeVersion: null,
            installedAt: null,
            // A failed recovery candidate keeps its original attempt linkage so the
            // retained staged bytes stay honestly resumable instead of orphaned.
            attemptId: recoveredCandidate ? interruptedAttempt.attemptId : state.attemptId,
            progress: recoveredCandidate ? interruptedAttempt.progress : null,
            validation: null,
            processingAction: undefined,
            failure: restoreFailure(resource, failure),
            updatedAt: new Date().toISOString(),
          })
          continue
        }
      }
      if (state.status === 'indexing' && state.processingAction) {
        if (!deferLifecycleProcessing) await this.finishProcessing(resourceWithAcceptedPin(resource, state), state.processingAction)
        continue
      }
      if (state.status === 'queued' || state.status === 'downloading' || state.status === 'verifying' || state.status === 'activating') {
        await this.writeState(resource.id, {
          ...state,
          status: 'paused',
          failure: {
            code: 'interrupted',
            message: 'Acquisition was interrupted. Resume to continue from the durable staged bytes.',
          },
          updatedAt: new Date().toISOString(),
        })
      }
    }
    await this.removeOrphanAttempts(retainedAttempts)
  }

  scheduleInstalledValidation(resource, state) {
    if (this.jobs.has(resource.id)) return
    const job = new Promise((beginValidation) => setImmediate(beginValidation)).then(async () => {
      const validation = await this.verifyInstalledState(resource, state)
      const current = await this.readState(resource.id)
      // Only clear the marker if this is still the installed version we audited; a
      // concurrent remove/retry/acquire must not be reverted by this background result.
      if (current.revalidating && ['installed', 'update-available'].includes(current.status) && current.activeVersion === state.activeVersion) {
        await this.writeState(resource.id, { ...current, validation, revalidating: false, updatedAt: new Date().toISOString() })
      }
    }).catch(async (error) => {
      const failure = normalizeFailure(error)
      const current = await this.readState(resource.id)
      if (!['installed', 'update-available'].includes(current.status) || current.activeVersion !== state.activeVersion || !current.revalidating) return current
      // Match the synchronous initialize deep-validation failure cleanup so a background
      // integrity miss retires the same installed-facing fields rather than leaving a
      // half-installed error snapshot.
      return this.writeState(resource.id, {
        ...current,
        status: 'error',
        activeVersion: null,
        installedAt: null,
        progress: null,
        validation: null,
        revalidating: false,
        failure: restoreFailure(resource, failure),
        updatedAt: new Date().toISOString(),
      })
    }).finally(() => {
      if (this.jobs.get(resource.id) === job) this.jobs.delete(resource.id)
    })
    this.jobs.set(resource.id, job)
  }

  async listResources() {
    const catalog = this.catalog()
    return Promise.all(catalog.map(async (resource) => ({
      resource: publicResource(resource, catalog, this.catalogRegistry),
      state: await this.readState(resource.id),
    })))
  }

  async getResource(resourceId) {
    const resource = this.findResource(resourceId)
    if (!resource) return null
    return {
      resource: publicResource(resource, this.catalog(), this.catalogRegistry),
      state: await this.readState(resourceId),
    }
  }

  async ensureWorkEvidenceCompanions(workId) {
    const started = []
    for (const companion of evidenceCompanionsForWork(workId)) {
      try {
        if (this.jobs.has(companion.id)) continue
        const state = await this.readState(companion.id)
        if (state.status !== 'available' || state.activeVersion !== null) continue
        await this.start(companion.id)
        started.push(companion.id)
      } catch {
        // Companion evidence fetches are automatic enhancements and must never reject the
        // primary book request or stop remaining companions.
      }
    }
    return started
  }

  async ensureInstalledWorkCompanions() {
    const installedWorks = new Set()
    for (const resource of this.catalog()) {
      if (resource.kind !== 'corpus' || !resource.work) continue
      const state = await this.readState(resource.id).catch(() => null)
      if (state && state.activeVersion !== null && state.status !== 'removing') {
        installedWorks.add(resource.work)
      }
    }
    const started = []
    for (const workId of installedWorks) {
      started.push(...await this.ensureWorkEvidenceCompanions(workId))
    }
    return started
  }

  async checkLiveService(resourceId) {
    const resource = this.requireResource(resourceId)
    if (resource.delivery !== 'live') {
      throw acquisitionError('incompatible', `${resource.title} is an installed resource, not a live service.`)
    }
    if (this.jobs.has(resourceId)) return this.jobs.get(resourceId)

    const job = this.verifyLiveService(resource).catch(async (error) => {
      const failure = normalizeFailure(error)
      return this.markUnavailable(resource.id, failure.code, failure.message, failure.details)
    }).finally(() => {
      this.jobs.delete(resourceId)
    })
    this.jobs.set(resourceId, job)
    return job
  }

  // Records a live-service check made in the reader's browser (see live-plan in the server):
  // the same validation as checkLiveService, over what the browser fetched.
  async acceptBrowserLiveCheck(resourceId, { metadata, tileChecks }) {
    const resource = this.requireResource(resourceId)
    if (resource.delivery !== 'live') {
      throw acquisitionError('incompatible', `${resource.title} is an installed resource, not a live service.`)
    }
    return this.withLock(resource.id, async () => {
      try {
        const validation = { ...validateLiveVectorService(resource, metadata, tileChecks), checkedAt: new Date().toISOString(), checkedIn: 'browser' }
        return this.writeState(resource.id, {
          ...await this.readState(resource.id),
          status: 'online',
          activeVersion: null,
          installedAt: null,
          attemptId: null,
          progress: null,
          validation,
          failure: null,
          updatedAt: validation.checkedAt,
        })
      } catch (error) {
        const failure = normalizeFailure(error)
        return this.markUnavailable(resource.id, failure.code, failure.message, failure.details)
      }
    })
  }

  start(resourceId, { acceptPublishedVersion = false, acceptLicense = false } = {}) {
    const resource = this.requireResource(resourceId)
    if (resource.trustTier === 'local') return this.readState(resourceId)
    if (resource.delivery === 'live') return this.checkLiveService(resourceId)
    if (resource.trustTier === 'publisher' && resource.license?.acceptance === 'required') {
      const alreadyAccepted = this.catalogRegistry ? this.catalogRegistry.isLicenseAccepted(resource) : resource.license.accepted === true
      if (!alreadyAccepted && !acceptLicense) {
        return Promise.reject(acquisitionError(
          'license-acceptance-required',
          `Review and accept the ${resource.sourceName} license before downloading ${resource.title}.`,
          { license: publicLicenseInfo(resource, this.catalogRegistry) },
        ))
      }
    }
    if (this.jobs.has(resourceId)) return this.jobStartStates.get(resourceId) ?? this.readState(resourceId)

    let resolveStart
    let rejectStart
    let startSettled = false
    const startState = new Promise((resolveStartState, rejectStartState) => {
      resolveStart = resolveStartState
      rejectStart = rejectStartState
    })
    const settleStart = (state) => {
      if (!startSettled) {
        startSettled = true
        resolveStart(state)
      }
      return state
    }
    const job = Promise.resolve().then(async () => {
      if (acceptLicense && resource.trustTier === 'publisher' && resource.license?.acceptance === 'required' && this.catalogRegistry) {
        await this.catalogRegistry.acceptLicense({ resourceId })
      }
      const previous = await this.readState(resourceId)
      const stalePin = pinOverrideMissingCatalogAssets(resource, previous)
      const effective = stalePin ? resource : resourceWithAcceptedPin(resource, previous)
      // Reviewed-baseline drift gate (see issue #1 and docs/spec.md): when the publisher's
      // current version differs from the reviewed baseline, the drifted bytes are surfaced
      // as update-available and are never activated as a reviewed baseline without an
      // explicit version review, even on a first acquisition of a not-yet-installed
      // resource. Accepting the comparison (acceptPublishedVersion) proceeds to acquire.
      // An accepted local pin counts as the reviewed target (the user reviewed it here).
      if (resource.reviewedVersion !== effective.publishedVersion && previous.activeVersion !== effective.publishedVersion && (!previous.pinOverride || stalePin) && !acceptPublishedVersion) {
        return settleStart(await this.writeState(resourceId, {
          ...previous,
          status: 'update-available',
          updateComparison: {
            available: true,
            reviewedVersion: resource.reviewedVersion,
            publishedVersion: resource.publishedVersion,
            rights: resource.rights,
            scope: resource.scope,
          },
          failure: null,
          updatedAt: new Date().toISOString(),
        }))
      }

      this.acquisitionJobs.add(resourceId)
      settleStart(await this.writeState(resourceId, {
        ...previous,
        status: 'queued',
        failure: null,
        updatedAt: new Date().toISOString(),
      }))
      return this.runQueuedAcquisition(resource)
    }).catch(async (error) => {
      try {
        const failure = normalizeFailure(error)
        return settleStart(await this.fail(resource.id, failure.code, failure.message, failure.details))
      } catch (stateError) {
        if (!startSettled) rejectStart(stateError)
        throw stateError
      }
    }).finally(() => {
      this.acquisitionJobs.delete(resourceId)
      if (this.jobs.get(resourceId) === job) this.jobs.delete(resourceId)
      if (this.jobStartStates.get(resourceId) === startState) this.jobStartStates.delete(resourceId)
      this.abortControllers.delete(resourceId)
    })
    this.jobs.set(resourceId, job)
    this.jobStartStates.set(resourceId, startState)
    job.catch(() => undefined)
    return startState
  }

  async pause(resourceId) {
    const state = await this.readState(resourceId)
    if (!['downloading', 'queued'].includes(state.status)) return state
    this.abortControllers.get(resourceId)?.abort(new Error('PAUSED_BY_USER'))
    await this.flushAssetProgress(resourceId)
    // Re-check the status inside the serialized state write: an acquisition that had already
    // reached validation/activation (which does not observe the abort signal) may complete
    // between the guard above and this write, and must not be reverted to paused.
    return this.updateState(resourceId, (current) => (
      ['downloading', 'queued'].includes(current.status)
        ? { ...current, status: 'paused', failure: null, updatedAt: new Date().toISOString() }
        : current
    ))
  }

  async retry(resourceId, options = {}) {
    const resource = this.requireResource(resourceId)
    let state = await this.readState(resourceId)
    if (state.processingAction && ['indexing', 'error'].includes(state.status)) {
      if (this.jobs.has(resourceId)) return state
      if (state.status === 'error') {
        state = await this.writeState(resourceId, {
          ...state,
          status: 'indexing',
          failure: null,
          updatedAt: new Date().toISOString(),
        })
      }
      this.acquisitionJobs.add(resourceId)
      const job = this.finishProcessing(resourceWithAcceptedPin(resource, state), state.processingAction).finally(() => {
        this.acquisitionJobs.delete(resourceId)
        if (this.jobs.get(resourceId) === job) this.jobs.delete(resourceId)
      })
      this.jobs.set(resourceId, job)
      job.catch(() => undefined)
      return state
    }
    if (resource.delivery === 'live' && ['unchecked', 'unavailable', 'error'].includes(state.status)) {
      return this.checkLiveService(resourceId)
    }
    if (this.jobs.has(resourceId)) return this.jobStartStates.get(resourceId) ?? this.readState(resourceId)
    if (!['paused', 'error', 'update-available'].includes(state.status)) return state
    if (state.status === 'error' && ['corrupt', 'incomplete', 'incompatible', 'unreadable-state'].includes(state.failure?.code)) {
      if (isUuid(state.attemptId)) {
        try {
          await rm(await this.verifiedAttemptDirectory(resourceId, state.attemptId), { recursive: true, force: true })
        } catch {
          // Invalid or already-removed staged data is replaced with a fresh attempt below.
        }
      }
      state = await this.writeState(resourceId, { ...state, attemptId: null, progress: null })
    }
    return this.start(resourceId, options)
  }

  async runQueuedAcquisition(resource) {
    await this.waitForAcquisitionSlot()
    try {
      const state = await this.readState(resource.id)
      if (state.status !== 'queued') return state
      return await this.acquire(resource)
    } finally {
      this.releaseAcquisitionSlot()
    }
  }

  async waitForAcquisitionSlot() {
    if (this.activeAcquisitions < this.maxConcurrentAcquisitions) {
      this.activeAcquisitions += 1
      return
    }
    await new Promise((resolveWaiter) => this.acquisitionWaiters.push(resolveWaiter))
    this.activeAcquisitions += 1
  }

  releaseAcquisitionSlot() {
    this.activeAcquisitions -= 1
    this.acquisitionWaiters.shift()?.()
  }

  async compareUpdate(resourceId) {
    const catalogResource = this.requireResource(resourceId)
    if (catalogResource.trustTier === 'local') return this.readState(resourceId)
    if (catalogResource.delivery === 'live') return this.checkLiveService(resourceId)
    const existing = this.compareJobs.get(resourceId)
    if (existing) return existing

    const job = this.runCompareUpdate(catalogResource).finally(() => {
      if (this.compareJobs.get(resourceId) === job) this.compareJobs.delete(resourceId)
    })
    this.compareJobs.set(resourceId, job)
    return job
  }

  async runCompareUpdate(catalogResource) {
    const resourceId = catalogResource.id
    const initialState = await this.readState(resourceId)
    const stalePin = pinOverrideMissingCatalogAssets(catalogResource, initialState)
    const resource = stalePin ? catalogResource : resourceWithAcceptedPin(catalogResource, initialState)
    const activeManifest = initialState.activeVersion !== null && (initialState.activeVersion !== resource.publishedVersion || stalePin)
      ? await this.readActiveManifest(resourceId).catch(() => null)
      : null
    // When the installed copy is already behind the app's shipped catalog and every asset
    // that actually differs from the active manifest is shipped locally (reviewedSource or
    // local-file), never hide the catalog update behind an unreachable external publisher.
    const remoteAssets = isLocalCatalogUpdate(resource, activeManifest)
      ? localCatalogRemoteAssets(resource, activeManifest)
      : await Promise.all(resource.assets.filter((candidate) => candidate.kind === 'download').map(async (asset) => {
          // A local-file asset has no publisher endpoint by design. Its catalog pin is the
          // update contract: a newer application release can offer a newer exact file, while
          // checking the current release must stay offline and must never probe the metadata
          // URL as though it were a pack download.
          if (asset.acquisition?.kind === 'local-file') {
            return {
              assetId: asset.id,
              ok: true,
              localFile: true,
              bytes: asset.bytes,
              expectedBytes: asset.bytes,
            }
          }
          // A reviewed copy shipped with the application is kept because its publisher cannot
          // serve those exact bytes to the application (a browser challenge, a live wiki, a private
          // repository). Probing that publisher can only fail or report drift that needs a reviewed
          // release, so the shipped copy's pin is the update contract, as for a local file.
          if (asset.reviewedSource) {
            return {
              assetId: asset.id,
              ok: true,
              reviewedCopy: true,
              bytes: asset.bytes,
              expectedBytes: asset.bytes,
            }
          }
          // The publisher answers first; a reviewed mirror of the same pinned bytes answers only
          // when the publisher cannot, and the result names which source was checked.
          let publisherResult = null
          for (const [index, url] of reviewedSourceUrls(asset).entries()) {
            let result
            try {
              const response = await this.fetchReviewedResponse(url, {
                method: 'HEAD',
                signal: AbortSignal.timeout(this.updateRequestTimeoutMs),
              }, asset.allowedRedirectHosts ?? [])
              result = {
                assetId: asset.id,
                ok: isCompletedFileResponse(response, { asset }),
                ...(index > 0 ? { mirrorUrl: url } : {}),
                etag: response.headers.get('etag'),
                lastModified: response.headers.get('last-modified'),
                bytes: numberHeader(response.headers.get('content-length')),
                expectedBytes: asset.acquisition?.kind === 'nb-iiif-alto-bundle'
                  ? asset.acquisition.manifestBytes
                  : asset.bytes,
              }
            } catch (error) {
              result = { assetId: asset.id, ok: false, error: String(error) }
            }
            if (result.ok) return result
            publisherResult ??= result
          }
          return publisherResult
        }))

    const failedAssets = remoteAssets.filter((remote) => !remote.ok)
    const canStage = RESTAGEABLE_VALIDATOR_KINDS.has(catalogResource.validator.kind)

    // Apply the comparison result under the resource lock and re-read the durable state, so a
    // concurrent acquisition cannot be clobbered. If the resource is mid-flight (queued,
    // downloading, verifying, activating, removing) the update check only records the remote
    // observation and never rewrites the acquisition status.
    return this.withLock(resourceId, async () => {
      const snapshot = await this.readState(resourceId)
      const previousStaged = snapshot.updateComparison?.staged
      const stagedDirExists = previousStaged
        ? await this.verifiedAttemptDirectory(resourceId, previousStaged.attemptId).then(() => true, () => false)
        : false

      return this.updateState(resourceId, (state) => {
        // If the resource was installed when this check started and was removed while we were
        // probing the publisher, never resurrect it into update-available.
        if (initialState.activeVersion !== null && state.activeVersion === null && state.status === 'available') {
          return state
        }
        const stalePinNow = pinOverrideMissingCatalogAssets(catalogResource, state)
        const effective = stalePinNow ? catalogResource : resourceWithAcceptedPin(catalogResource, state)
        // Publisher drift: compute against the current effective (catalog or accepted) pin so
        // an update that finished while we waited on the lock is never reverted to stale drift.
        const changedAssets = remoteAssets.flatMap((remote) => {
          const asset = effective.assets.find((candidate) => candidate.id === remote.assetId)
          const expectedBytes = asset?.acquisition?.kind === 'nb-iiif-alto-bundle'
            ? asset.acquisition.manifestBytes
            : asset?.bytes
          if (!(remote.ok && expectedBytes && remote.bytes !== null && expectedBytes !== remote.bytes)) return []
          return [{
            assetId: remote.assetId,
            name: asset.name,
            pinnedBytes: expectedBytes,
            pinnedSha256: asset.acquisition?.kind === 'nb-iiif-alto-bundle'
              ? asset.acquisition.manifestSha256
              : asset.sha256 ?? null,
            remoteBytes: remote.bytes,
            lastModified: remote.lastModified ?? null,
          }]
        })
        const inFlight = ['queued', 'downloading', 'verifying', 'activating', 'indexing', 'removing'].includes(state.status)
        const publisherChanged = changedAssets.length > 0
        const versionBehind = state.activeVersion !== effective.publishedVersion || stalePinNow
        // A changed publisher file is an actionable update only for restageable resources;
        // an unchanged publisher still offers the catalog's own reviewed->published step.
        const available = !inFlight && failedAssets.length === 0 && (publisherChanged ? canStage : versionBehind)
        const failure = inFlight
          ? state.failure
          : failedAssets.length > 0
            ? {
                code: 'source-unreachable',
                message: 'The publisher could not be reached, so update availability remains unknown.',
                details: { failedAssets },
              }
            : publisherChanged && !canStage
              ? {
                  code: 'incompatible',
                  message: 'The publisher changed this file since it was reviewed here, and this resource type needs a reviewed release to adopt it.',
                  details: { changedAssets },
                }
              : null

        const status = inFlight
          ? state.status
          : failure
            ? (state.activeVersion ? state.status : 'error')
            : available
              ? 'update-available'
              : (state.activeVersion ? 'installed' : state.status)

        // A previously staged snapshot stays valid only while the publisher still serves
        // exactly those bytes AND its staged bytes still exist on disk (a restart sweeps
        // the staging area); anything else makes it stale and the review re-downloads.
        const currentStaged = state.updateComparison?.staged
        const stagedStillCurrent = currentStaged
          && currentStaged.attemptId === previousStaged?.attemptId
          && stagedDirExists
          && currentStaged.assets.every((stagedAsset) => {
            const remote = remoteAssets.find((candidate) => candidate.assetId === stagedAsset.assetId)
            return remote?.ok && remote.bytes === stagedAsset.bytes
          })

        return {
          ...state,
          status,
          failure,
          updateComparison: {
            available: failure ? null : available,
            reviewedVersion: resource.reviewedVersion,
            publishedVersion: effective.publishedVersion,
            rights: effective.rights,
            scope: effective.scope,
            remoteAssets,
            changedAssets,
            canStage,
            checkedAt: new Date().toISOString(),
            ...(stagedStillCurrent ? { staged: currentStaged } : {}),
          },
          updatedAt: new Date().toISOString(),
        }
      })
    })
  }

  // Downloads the publisher's CURRENT bytes into a staged attempt for review: exact size
  // and SHA-256 recorded, the structural USFM audit run, and the resulting proposed pin
  // (with the counts recorded from the downloaded bytes themselves) written into
  // updateComparison.staged. Nothing installs here — acceptStagedUpdate does that after
  // the user has reviewed what changed.
  async stageUpdate(resourceId) {
    const catalogResource = this.requireResource(resourceId)
    if (catalogResource.delivery === 'live') {
      throw acquisitionError('incompatible', `${catalogResource.title} is a live service with no downloadable update to stage.`)
    }
    if (!RESTAGEABLE_VALIDATOR_KINDS.has(catalogResource.validator.kind)) {
      throw acquisitionError('incompatible', `${catalogResource.title} needs a reviewed release to adopt a changed publisher file.`)
    }
    if (this.stageJobs.has(resourceId)) return this.stageJobs.get(resourceId)
    if (this.acceptJobs.has(resourceId)) return this.acceptJobs.get(resourceId)
    if (this.acquisitionJobs.has(resourceId) && this.jobs.has(resourceId)) return this.jobs.get(resourceId)

    const job = this.withLock(resourceId, async () => {
      let state = await this.readState(resourceId)
      if (['queued', 'downloading', 'verifying', 'activating', 'indexing', 'removing'].includes(state.status)) {
        throw acquisitionError('concurrent-operation', 'Another operation is already running for this resource.')
      }
      const resource = resourceWithAcceptedPin(catalogResource, state)
      const downloadAssets = resource.assets.filter((candidate) => candidate.kind === 'download')
      const attemptId = randomUUID()
      const attemptDirectory = join(await this.managedDirectory('attempts'), `${safeSegment(resourceId)}-${attemptId}`)
      await mkdir(attemptDirectory, { recursive: true })
      await this.verifiedAttemptDirectory(resourceId, attemptId)

      const baseComparison = state.updateComparison ?? {
        available: true,
        reviewedVersion: resource.reviewedVersion,
        publishedVersion: resource.publishedVersion,
        rights: resource.rights,
        scope: resource.scope,
      }
      state = await this.writeState(resourceId, {
        ...state,
        failure: null,
        progress: {
          assets: downloadAssets.map((asset) => ({ assetId: asset.id, completedBytes: 0, totalBytes: null, complete: false })),
          completedBytes: 0,
          totalBytes: null,
        },
        updateComparison: { ...baseComparison, staging: true },
        updatedAt: new Date().toISOString(),
      })

      try {
        const stagedAssets = []
        let lastModified = null
        for (const asset of downloadAssets) {
          const stagedAsset = await this.stagePublisherAsset(resource, asset, join(attemptDirectory, asset.name))
          stagedAssets.push({
            assetId: stagedAsset.assetId,
            name: asset.name,
            bytes: stagedAsset.bytes,
            sha256: stagedAsset.sha256,
            pinnedBytes: asset.bytes,
            pinnedSha256: asset.sha256 ?? null,
          })
          if (stagedAsset.lastModified) lastModified = stagedAsset.lastModified
        }
        await this.flushAssetProgress(resourceId)

        const staged = ['usfm', 'usfm-structural'].includes(resource.validator.kind)
          ? await stagedUsfmProposal(resource, attemptDirectory, attemptId, lastModified, stagedAssets)
          : await this.stagedPublisherProposal(resource, attemptDirectory, attemptId, lastModified, stagedAssets)

        const current = await this.readState(resourceId)
        const { staging: _staging, ...comparison } = current.updateComparison ?? baseComparison
        return await this.writeState(resourceId, {
          ...current,
          status: 'update-available',
          failure: null,
          progress: current.activeVersion ? completeProgress(resource) : null,
          updateComparison: { ...comparison, available: true, staged, checkedAt: new Date().toISOString() },
          updatedAt: new Date().toISOString(),
        })
      } catch (error) {
        await rm(attemptDirectory, { recursive: true, force: true }).catch(() => undefined)
        const failure = normalizeFailure(error)
        const current = await this.readState(resourceId)
        const { staging: _staging, staged: _staged, ...comparison } = current.updateComparison ?? baseComparison
        return this.writeState(resourceId, {
          ...current,
          failure,
          progress: current.activeVersion ? completeProgress(resource) : null,
          updateComparison: { ...comparison, checkedAt: new Date().toISOString() },
          updatedAt: new Date().toISOString(),
        })
      }
    }).finally(() => {
      if (this.stageJobs.get(resourceId) === job) this.stageJobs.delete(resourceId)
      if (this.jobs.get(resourceId) === job) this.jobs.delete(resourceId)
    })
    this.stageJobs.set(resourceId, job)
    this.jobs.set(resourceId, job)
    job.catch(() => undefined)
    return job
  }

  // Bounded download of a publisher's current (unpinned) bytes for update review. The
  // transfer is bounded by the response's own declared length, which in turn must stay
  // within a hard multiple of the pinned size — there is no exact byte contract yet;
  // recording one is the point of staging.
  async stagePublisherAsset(resource, asset, assetPath) {
    await mkdir(dirname(assetPath), { recursive: true })
    await assertManagedAssetPath(this.rootDirectory, 'attempts', assetPath)
    const requestSignal = AbortSignal.timeout(this.downloadRequestTimeoutMs)
    let response
    try {
      response = await this.fetchReviewedResponse(asset.url, { signal: requestSignal }, asset.allowedRedirectHosts ?? [])
    } catch (error) {
      if (error?.resourceFailure) throw error
      throw acquisitionError('source-unreachable', `${asset.name} could not be reached.`, { cause: String(error) })
    }
    await rejectUnlessCompletedFile(response, asset)
    if (!response.body) await rejectResponse(response, acquisitionError('source-unreachable', `${asset.name} returned no response body.`))

    const declaredBytes = numberHeader(response.headers.get('content-length'))
    const boundBytes = Math.min(Math.max((asset.bytes ?? 0) * 4, 16_000_000), 256_000_000)
    if (declaredBytes === null || declaredBytes <= 0 || declaredBytes > boundBytes) {
      await rejectResponse(response, acquisitionError('incompatible', `${asset.name} did not declare a bounded transfer size for review.`, { declaredBytes, boundBytes }))
    }

    const hash = createHash('sha256')
    let downloadedBytes = 0
    let lastPersisted = 0
    const transferLimit = new Transform({
      transform: (chunk, _encoding, callback) => {
        downloadedBytes += chunk.length
        if (downloadedBytes > declaredBytes) {
          callback(acquisitionError('incompatible', `${asset.name} exceeded its declared transfer size.`))
          return
        }
        hash.update(chunk)
        const now = Date.now()
        if (now - lastPersisted > 1_500) {
          lastPersisted = now
          this.queueAssetProgress(resource.id, asset.id, downloadedBytes, declaredBytes)
        }
        callback(null, chunk)
      },
    })
    const writeFlags = fileConstants.O_WRONLY | fileConstants.O_CREAT | fileConstants.O_TRUNC | (fileConstants.O_NOFOLLOW ?? 0)
    await assertManagedAssetPath(this.rootDirectory, 'attempts', assetPath)
    try {
      await pipeline(Readable.fromWeb(response.body), transferLimit, createWriteStream(assetPath, { flags: writeFlags, mode: 0o600 }))
    } catch (error) {
      if (error?.resourceFailure) throw error
      if (requestSignal.aborted) {
        throw acquisitionError('source-unreachable', `${asset.name} exceeded the bounded transfer time.`, { cause: String(error) })
      }
      throw error
    }
    await this.flushAssetProgress(resource.id)
    await this.updateAssetProgress(resource.id, asset.id, downloadedBytes, declaredBytes, true)
    if (downloadedBytes !== declaredBytes) {
      throw acquisitionError('incomplete', `${asset.name} ended before its declared byte length.`, { expected: declaredBytes, observed: downloadedBytes })
    }
    return { assetId: asset.id, bytes: downloadedBytes, sha256: hash.digest('hex'), lastModified: response.headers.get('last-modified') }
  }

  // Adopts a staged publisher snapshot as the new local pin: re-validates the staged bytes
  // against the recorded staged integrity and structure, persists the pin override, and
  // activates the staged attempt as the installed version. The user has already seen the
  // exact byte/hash changes in the review before this runs.
  async acceptStagedUpdate(resourceId) {
    const catalogResource = this.requireResource(resourceId)
    if (catalogResource.delivery === 'live') {
      throw acquisitionError('incompatible', `${catalogResource.title} is a live service and cannot be pinned.`)
    }
    const existingAccept = this.acceptJobs.get(resourceId)
    if (existingAccept) return existingAccept
    if (this.acquisitionJobs.has(resourceId) && this.jobs.has(resourceId)) {
      return this.jobs.get(resourceId)
    }

    const job = this.withLock(resourceId, async () => {
      if (!this.jobs.has(resourceId)) this.jobs.set(resourceId, job)
      const state = await this.readState(resourceId)
      if (['queued', 'downloading', 'verifying', 'activating', 'indexing', 'removing'].includes(state.status)) {
        throw acquisitionError('concurrent-operation', 'Another operation is already running for this resource.')
      }
      const staged = state.updateComparison?.staged
      if (!staged) {
        throw acquisitionError('incomplete', 'No downloaded publisher snapshot is staged. Run the update check first so there is something to review and accept.')
      }
      let attemptDirectory
      try {
        attemptDirectory = await this.verifiedAttemptDirectory(resourceId, staged.attemptId)
      } catch {
        // The staged bytes are gone (for example an app restart swept the staging area).
        // Drop the stale staged proposal so the next review honestly re-downloads instead
        // of offering an Accept that can never succeed.
        const { staged: _staged, ...comparison } = state.updateComparison
        await this.writeState(resourceId, {
          ...state,
          updateComparison: comparison,
          updatedAt: new Date().toISOString(),
        })
        throw acquisitionError('incomplete', 'The downloaded publisher snapshot is no longer staged. Check the update again to re-download it.')
      }

      const pin = {
        sourceVersion: staged.sourceVersion,
        acceptedAt: new Date().toISOString(),
        scope: staged.scope,
        validator: staged.validator,
        assets: Object.fromEntries(staged.assets.map((stagedAsset) => [stagedAsset.assetId, { bytes: stagedAsset.bytes, sha256: stagedAsset.sha256 }])),
      }
      const effective = resourceWithAcceptedPin(catalogResource, { pinOverride: pin })
      const assetPaths = new Map()
      for (const asset of effective.assets.filter((candidate) => candidate.kind === 'download')) {
        assetPaths.set(asset.id, join(attemptDirectory, asset.name))
      }

      const working = await this.writeState(resourceId, { ...state, status: 'verifying', failure: null, updatedAt: new Date().toISOString() })
      this.acquisitionJobs.add(resourceId)
      try {
        const validation = await validateResource(effective, assetPaths)
        await this.writeState(resourceId, { ...working, status: 'activating', pinOverride: pin, validation, updatedAt: new Date().toISOString() })
        return await this.activate(effective, staged.attemptId, attemptDirectory, validation)
      } catch (error) {
        const failure = normalizeFailure(error)
        if (['corrupt', 'incomplete', 'incompatible'].includes(failure.code)) {
          // The staged bytes failed their own recorded contract — discard them and drop
          // the staged proposal so the review flow starts from a fresh download.
          await rm(attemptDirectory, { recursive: true, force: true }).catch(() => undefined)
          const current = await this.readState(resourceId)
          const { staged: _staged, ...comparison } = current.updateComparison ?? {}
          return this.writeState(resourceId, {
            ...current,
            status: state.status,
            pinOverride: state.pinOverride ?? undefined,
            validation: state.validation,
            failure,
            updateComparison: current.updateComparison ? comparison : null,
            updatedAt: new Date().toISOString(),
          })
        }
        return this.fail(resourceId, failure.code, failure.message, failure.details)
      } finally {
        this.acquisitionJobs.delete(resourceId)
      }
    }).finally(() => {
      if (this.acceptJobs.get(resourceId) === job) this.acceptJobs.delete(resourceId)
      if (this.jobs.get(resourceId) === job) this.jobs.delete(resourceId)
    })
    this.acceptJobs.set(resourceId, job)
    if (!this.jobs.has(resourceId)) this.jobs.set(resourceId, job)
    return job
  }

  async remove(resourceId, { confirmDependencies = false } = {}) {
    const resource = this.requireResource(resourceId)
    if (resource.delivery === 'live') {
      throw acquisitionError('incompatible', 'A live service cannot be removed as an installed resource.')
    }
    if (!confirmDependencies) {
      return {
        blocked: true,
        dependencies: resource.dependentCapabilities,
        state: await this.readState(resourceId),
      }
    }
    if (resource.trustTier === 'local') {
      if (!this.localRemoveHandler) {
        throw acquisitionError('incompatible', 'Local pack removal is not configured on this store.')
      }
      if (this.releaseHandler) await this.releaseHandler({ resource })
      await this.localRemoveHandler(resourceId)
      return { blocked: false, state: defaultState(resourceId, resource) }
    }

    return this.withLock(resourceId, async () => {
      const state = await this.readState(resourceId)
      const active = await this.readActiveManifest(resourceId)
      if (!active) {
        // Nothing of Study's is installed, so a pack of this name in the shared store is not ours.
        return { blocked: false, state: await this.writeState(resourceId, defaultState(resourceId)) }
      }

      const removingDirectory = basename(active.directory)
      const removing = await this.writeState(resourceId, {
        ...state,
        status: 'removing',
        removingDirectory,
        failure: null,
        updatedAt: new Date().toISOString(),
      })
      if (this.releaseHandler) await this.releaseHandler({ resource })
      await this.removeActiveManifest(resourceId)
      await this.removeResourceVersions(resourceId)
      await this.writeState(resourceId, {
        ...defaultState(resourceId),
        status: 'indexing',
        processingAction: 'remove',
        previousInstalledAt: removing.installedAt,
        updatedAt: new Date().toISOString(),
      })
      return { blocked: false, state: await this.finishProcessing(resource, 'remove') }
    })
  }

  async readActiveManifest(resourceId) {
    const localResource = this.findResource(resourceId)
    if (localResource?.trustTier === 'local') {
      const localDir = this.catalogRegistry?.getLocalPackDirectory(resourceId) ?? localResource.localDirectory ?? null
      if (!localDir || !this.catalogRegistry?.localPacksDir) return null
      const rootReal = await realpath(this.catalogRegistry.localPacksDir)
      const dirStatus = await lstat(localDir)
      if (!dirStatus.isDirectory() || dirStatus.isSymbolicLink()) return null
      const resolvedDir = await realpath(localDir)
      if (!resolvedDir.startsWith(`${rootReal}${sep}`)) return null
      return {
        format: 'memex-study-data-pack',
        version: 1,
        resourceId: localResource.id,
        origin: 'local',
        sourceUrl: localResource.sourceUrl,
        sourceVersion: localResource.publishedVersion,
        reviewedVersion: localResource.reviewedVersion,
        rights: localResource.rights,
        attribution: localResource.attribution,
        scope: localResource.scope,
        installedAt: localResource.installedAt ?? new Date(0).toISOString(),
        directory: resolvedDir,
        storedDirectory: `${LOCAL_PACK_DIRECTORY_PREFIX}${localResource.id}`,
        assets: localResource.assets.map(({ id, kind, name }) => ({ id, kind, name })),
        validation: {
          integrity: localResource.assets.map(({ id, bytes, sha256 }) => ({ assetId: id, bytes, sha256 })),
          scope: localResource.validator ?? {},
        },
      }
    }
    try {
      const activeDirectory = await this.managedDirectory('active')
      const manifest = await readBoundedJsonFile(join(activeDirectory, `${safeSegment(resourceId)}.json`), 1_000_000)
      if (!isActiveManifest(manifest, resourceId)) throw new SyntaxError('The active resource manifest has an invalid shape.')
      return { ...manifest, storedDirectory: manifest.directory, directory: await this.verifiedVersionDirectory(resourceId, manifest.directory) }
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }

  // Serving reads must refuse a resource whose state does not claim an active installed
  // version: after a failed recovery or revalidation, the active manifest survives on disk
  // as retry evidence, and content behind an honest error state must never serve through
  // any consumer surface (corpus, atlas, graph, or HTTP asset route).
  async requireServableState(resource) {
    const state = await this.readState(resource.id)
    if (!state.activeVersion || state.status === 'error' || state.status === 'removing') throw acquisitionError('not-installed', `${resource.title} has no active installed version.`)
  }

  // Read an installed asset's bytes for local corpus parsing, using the same containment and
  // handle-identity checks as the HTTP asset route so a swapped path or reparse point cannot
  // redirect the read outside the verified version directory.
  async readInstalledAsset(resourceId, assetId, { maxBytes = 64 * 1024 * 1024 } = {}) {
    const resource = this.findResource(resourceId)
    if (!resource) throw acquisitionError('not-found', `Unknown resource ${resourceId}.`)
    const asset = resource.assets.find((candidate) => candidate.id === assetId)
    if (!asset) throw acquisitionError('not-found', `Unknown asset ${assetId} for ${resourceId}.`)
    await this.requireServableState(resource)
    const manifest = await this.readActiveManifest(resourceId)
    if (!manifest) throw acquisitionError('not-installed', `${resource.title} has no active installed version.`)
    const directory = resolve(manifest.directory) + sep
    const filePath = resolve(manifest.directory, asset.name)
    if (!filePath.startsWith(directory)) throw acquisitionError('incompatible', 'The installed asset path escapes managed storage.')
    const pathStatus = await lstat(filePath)
    const resolvedFile = await realpath(filePath)
    if (!pathStatus.isFile() || pathStatus.isSymbolicLink() || !resolvedFile.startsWith(directory)) {
      throw acquisitionError('incompatible', 'The installed asset is not a managed regular file.')
    }
    const handle = await open(filePath, fileConstants.O_RDONLY | (fileConstants.O_NOFOLLOW ?? 0))
    try {
      const file = await handle.stat()
      const currentPathStatus = await lstat(filePath)
      const currentResolvedFile = await realpath(filePath)
      // Compare the opened descriptor's device/inode identity to the freshly re-lstat'd path
      // (as the HTTP asset route does), not just the realpath string, so a directory swapped
      // between the pre-open check and open() to a different underlying file is rejected.
      if (!file.isFile() || file.nlink !== 1 || currentPathStatus.dev !== file.dev || currentPathStatus.ino !== file.ino || currentResolvedFile !== resolvedFile || !currentResolvedFile.startsWith(directory)) {
        throw acquisitionError('incompatible', 'The installed asset does not have a safe managed-file identity.')
      }
      if (file.size > maxBytes) throw acquisitionError('incompatible', `The installed asset ${asset.name} exceeds the bounded read size.`)
      return { bytes: await handle.readFile(), assetName: asset.name, sourceVersion: manifest.sourceVersion }
    } finally {
      await handle.close()
    }
  }

  // Like readInstalledAsset, but returns a still-open, containment- and identity-verified read
  // handle instead of buffering the whole file, so a caller can STREAM a multi-hundred-megabyte
  // installed archive (e.g. the Pleiades tarball) through server/archive.mjs's readTarGzipEntries
  // without loading it into the heap or losing the O_NOFOLLOW/dev-ino guarantee to a fresh path
  // re-open. The caller MUST close the returned handle. (readInstalledAsset stays the right choice
  // for small assets that fit the bounded in-memory read.)
  async openVerifiedInstalledAsset(resourceId, assetId) {
    const resource = this.findResource(resourceId)
    if (!resource) throw acquisitionError('not-found', `Unknown resource ${resourceId}.`)
    const asset = resource.assets.find((candidate) => candidate.id === assetId)
    if (!asset) throw acquisitionError('not-found', `Unknown asset ${assetId} for ${resourceId}.`)
    await this.requireServableState(resource)
    const manifest = await this.readActiveManifest(resourceId)
    if (!manifest) throw acquisitionError('not-installed', `${resource.title} has no active installed version.`)
    const directory = resolve(manifest.directory) + sep
    const filePath = resolve(manifest.directory, asset.name)
    if (!filePath.startsWith(directory)) throw acquisitionError('incompatible', 'The installed asset path escapes managed storage.')
    const pathStatus = await lstat(filePath)
    const resolvedFile = await realpath(filePath)
    if (!pathStatus.isFile() || pathStatus.isSymbolicLink() || !resolvedFile.startsWith(directory)) {
      throw acquisitionError('incompatible', 'The installed asset is not a managed regular file.')
    }
    const handle = await open(filePath, fileConstants.O_RDONLY | (fileConstants.O_NOFOLLOW ?? 0))
    try {
      const file = await handle.stat()
      const currentPathStatus = await lstat(filePath)
      const currentResolvedFile = await realpath(filePath)
      if (!file.isFile() || file.nlink !== 1 || currentPathStatus.dev !== file.dev || currentPathStatus.ino !== file.ino || currentResolvedFile !== resolvedFile || !currentResolvedFile.startsWith(directory)) {
        throw acquisitionError('incompatible', 'The installed asset does not have a safe managed-file identity.')
      }
      if (file.size > (asset.transferBytes ?? 512 * 1024 * 1024)) throw acquisitionError('incompatible', `The installed asset ${asset.name} exceeds the bounded stream size.`)
      return { handle, path: resolvedFile, size: file.size, assetName: asset.name, sourceVersion: manifest.sourceVersion }
    } catch (error) {
      await handle.close()
      throw error
    }
  }

  async verifyInstalledState(resource, state, { deep = true } = {}) {
    // Verification runs against the effective contract: the catalog pin, or the accepted
    // publisher pin the user adopted through the update review flow.
    resource = resourceWithAcceptedPin(resource, state)
    const manifest = await this.readActiveManifest(resource.id)
    if (!manifest) throw acquisitionError('incomplete', 'The active resource manifest is missing.')
    if (manifest.format !== 'memex-study-data-pack' || manifest.version !== 1 || manifest.resourceId !== resource.id || manifest.sourceVersion !== state.activeVersion) {
      throw acquisitionError('incompatible', 'The active resource manifest does not match the persisted installed state.')
    }

    const integrityRows = manifest.validation?.integrity
    if (!Array.isArray(integrityRows)) throw acquisitionError('incomplete', 'The active resource manifest has no integrity evidence.')
    const integrityByAsset = new Map(integrityRows.map((row) => [row.assetId, row]))
    if (integrityByAsset.size !== integrityRows.length) throw acquisitionError('incomplete', 'The active resource manifest repeats an asset integrity record.')

    const contract = classifyInstalledAssetContract(resource, manifest.assets, manifest.sourceVersion)
    if (!contract) {
      throw acquisitionError('incompatible', 'The active resource manifest does not match the exact reviewed asset set.')
    }
    const { currentAssets, installedAssets: downloadAssets, retiredAssets, usedRetiredContract, predecessorMatch = false } = contract
    if (integrityByAsset.size !== downloadAssets.length) throw acquisitionError('incomplete', 'The active resource manifest integrity set is incomplete.')
    const assetPaths = new Map()
    for (const manifestAsset of downloadAssets) {
      const catalogAsset = resource.assets.find((asset) => asset.id === manifestAsset.id)
        ?? retiredAssets.find((asset) => asset.id === manifestAsset.id)
      const integrity = integrityByAsset.get(manifestAsset.id)
      if (!integrity || !Number.isSafeInteger(integrity.bytes) || !/^[a-f0-9]{64}$/.test(integrity.sha256 ?? '')) {
        throw acquisitionError('incomplete', `The active resource manifest has invalid integrity evidence for ${manifestAsset.id}.`)
      }
      if (manifest.sourceVersion === resource.publishedVersion && (
        integrity.sha256 !== catalogAsset?.sha256 || integrity.bytes !== catalogAsset?.bytes
      )) {
        throw acquisitionError('corrupt', `The active ${manifestAsset.id} integrity evidence no longer matches the reviewed catalog.`)
      }

      const assetPath = resolve(manifest.directory, manifestAsset.name)
      if (!assetPath.startsWith(`${manifest.directory}${sep}`)) {
        throw acquisitionError('incompatible', 'The active resource manifest contains an invalid asset path.')
      }
      const assetStatus = await lstat(assetPath)
      if (!assetStatus.isFile() || assetStatus.isSymbolicLink()) {
        throw acquisitionError('incompatible', `The active ${manifestAsset.id} artifact is not a managed regular file.`)
      }
      const resolvedAsset = await realpath(assetPath)
      if (!resolvedAsset.startsWith(`${manifest.directory}${sep}`) || assetStatus.size !== integrity.bytes) {
        throw acquisitionError('incomplete', `The active ${manifestAsset.id} artifact is missing or has an unexpected size.`)
      }
      assetPaths.set(manifestAsset.id, resolvedAsset)
    }

    if (!deep) return manifest.validation

    const resourceForValidation = installedVerificationResource(resource, contract, manifest, integrityByAsset)
    const validation = await validateResource(resourceForValidation, assetPaths)
    const verifiedIntegrity = new Map(validation.integrity.map((row) => [row.assetId, row]))
    const expectedIntegrityAssets = usedRetiredContract
      ? currentAssets
      : predecessorMatch
        ? downloadAssets
        : currentAssets
    for (const expectedAsset of expectedIntegrityAssets) {
      const integrity = integrityByAsset.get(expectedAsset.id)
      const verified = verifiedIntegrity.get(expectedAsset.id)
      if (!verified || verified.bytes !== integrity.bytes || verified.sha256 !== integrity.sha256) {
        throw acquisitionError('corrupt', `The installed ${expectedAsset.id} artifact no longer matches its acquired integrity evidence.`)
      }
    }
    for (const retiredAsset of retiredAssets) {
      const integrity = integrityByAsset.get(retiredAsset.id)
      const observedSha256 = await hashFile(assetPaths.get(retiredAsset.id))
      if (observedSha256 !== integrity.sha256 || observedSha256 !== retiredAsset.sha256) {
        throw acquisitionError('corrupt', `The retired ${retiredAsset.id} artifact no longer matches its reviewed integrity evidence.`)
      }
    }
    const metadataChanged = manifest.sourceUrl !== resource.sourceUrl
      || manifest.reviewedVersion !== resource.reviewedVersion
      || manifest.rights !== resource.rights
      || manifest.attribution !== resource.attribution
      || manifest.scope !== resource.scope
      || JSON.stringify(manifest.validation) !== JSON.stringify(validation)
    if (usedRetiredContract || (metadataChanged && manifest.sourceVersion === resource.publishedVersion && !predecessorMatch)) {
      await this.writeActiveManifest(resource.id, {
        ...manifest,
        sourceUrl: resource.sourceUrl,
        reviewedVersion: resource.reviewedVersion,
        rights: resource.rights,
        attribution: resource.attribution,
        scope: resource.scope,
        directory: manifest.storedDirectory,
        assets: currentAssets,
        validation,
      })
    }
    // The current manifest is durable before retired bytes are touched. Cleanup is idempotent
    // maintenance: a locked file or interrupted unlink must never disable the newly validated
    // 14-asset atlas, and the next deep startup audit safely retries exact reviewed files.
    // A pack version never changes, so only a private folder is tidied.
    if (!manifest.storedDirectory.startsWith(PACK_DIRECTORY_PREFIX)) await removeRetiredManagedAssets(resource, manifest.sourceVersion, manifest.directory).catch(() => undefined)
    if (usedRetiredContract) await this.removeResourceVersions(resource.id, manifest.directory).catch(() => undefined)
    return validation
  }

  async readState(resourceId) {
    const localResource = this.findResource(resourceId)
    if (localResource?.trustTier === 'local') {
      return withResourcePhase({
        resourceId: localResource.id,
        status: 'installed',
        activeVersion: localResource.publishedVersion,
        installedAt: localResource.installedAt ?? new Date(0).toISOString(),
        attemptId: null,
        progress: null,
        validation: {
          integrity: localResource.assets.map(({ id, bytes, sha256 }) => ({ assetId: id, bytes, sha256 })),
          scope: localResource.validator ?? {},
        },
        failure: null,
        updateComparison: null,
        updatedAt: localResource.installedAt ?? new Date(0).toISOString(),
      })
    }
    await this.stateWrites.get(resourceId)?.catch(() => undefined)
    return this.readStateFile(resourceId)
  }

  async readStateFile(resourceId) {
    const resource = this.findResource(resourceId)
    const stateDirectory = await this.managedDirectory('state')
    const statePath = join(stateDirectory, `${safeSegment(resourceId)}.json`)
    try {
      const state = await readBoundedJsonFile(statePath, 1_000_000)
      if (!isResourceState(state, resourceId, resource)) throw new SyntaxError('The persisted resource state has an invalid shape.')
      return withResourcePhase(state.progress ? { ...state, progress: normalizeProgress(state.progress) } : state)
    } catch (error) {
      if (error.code === 'ENOENT') return defaultState(resourceId, resource)
      if (!(error instanceof SyntaxError)) throw error
      try {
        await rename(statePath, `${statePath}.invalid.${randomUUID()}.json`)
      } catch (renameError) {
        if (renameError.code !== 'ENOENT') {
          const state = unreadableState(resourceId, `${error.message} The invalid state file could not be quarantined: ${renameError.message}`, { setAside: false, resource })
          await this.writeStateJson(resourceId, state)
          return withResourcePhase(state)
        }
      }
      const state = unreadableState(resourceId, error.message, { setAside: true, resource })
      await this.writeStateJson(resourceId, state)
      return withResourcePhase(state)
    }
  }

  async acquire(resource) {
    return this.withLock(resource.id, async () => {
      const availableBytes = await availableStorageBytes(this.rootDirectory)
      if (availableBytes !== null && availableBytes < resource.requiredDiskBytes) {
        return this.fail(resource.id, 'insufficient-storage', 'The resource requires more free storage than is currently available.', {
          requiredBytes: resource.requiredDiskBytes,
          availableBytes,
        })
      }

      const previous = await this.readState(resource.id)
      // An accepted publisher pin replaces the catalog contract for this acquisition, unless
      // the catalog has added new assets that the old pin predates (updating adopts the full
      // catalog contract cleanly while reusing every unchanged file already on disk).
      const stalePin = pinOverrideMissingCatalogAssets(resource, previous)
      resource = stalePin ? resource : resourceWithAcceptedPin(resource, previous)
      // Keep a staged attempt whenever one exists. start() writes queued before acquire()
      // runs, so a paused/error attempt that already holds publisher files must not be
      // replaced by a new empty directory that re-fetches Utrecht and hits their check again.
      const reusableAttempt = isUuid(previous.attemptId)
      const attemptId = reusableAttempt
        ? previous.attemptId
        : randomUUID()
      const attemptDirectory = join(await this.managedDirectory('attempts'), `${safeSegment(resource.id)}-${attemptId}`)
      await mkdir(attemptDirectory, { recursive: true })
      await this.verifiedAttemptDirectory(resource.id, attemptId)
      const abortController = new AbortController()
      this.abortControllers.set(resource.id, abortController)

      let state = await this.writeState(resource.id, {
        ...previous,
        resourceId: resource.id,
        attemptId,
        status: 'downloading',
        failure: null,
        progress: reusableAttempt ? previous.progress : emptyProgress(resource),
        startedAt: reusableAttempt ? previous.startedAt : new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })

      try {
        const activeManifest = await this.readActiveManifest(resource.id).catch(() => null)
        const preferReviewedSource = previous.activeVersion !== null
          && previous.activeVersion !== resource.publishedVersion
          && isLocalCatalogUpdate(resource, activeManifest)
        const assetPaths = new Map()
        for (const asset of resource.assets) {
          const assetPath = join(attemptDirectory, asset.name)
          assetPaths.set(asset.id, assetPath)
          await this.acquireDownload(resource, asset, assetPath, abortController.signal, { activeManifest, preferReviewedSource })
        }

        state = await this.writeState(resource.id, {
          ...await this.readState(resource.id),
          status: 'verifying',
          failure: null,
          updatedAt: new Date().toISOString(),
        })
        // Re-verify the staged directory identity before hashing so a junction swap after
        // the last write cannot make integrity validation inspect bytes outside managed
        // storage.
        await this.verifiedAttemptDirectory(resource.id, attemptId)
        const observed = await observeDownloadedAssets(resource, assetPaths)
        const pinOverride = downloadedAssetsMatchContract(resource, observed)
          ? (stalePin ? undefined : previous.pinOverride)
          : await this.pinForDownloadedAssets(resource, assetPaths, observed)
        const effective = resourceWithAcceptedPin(resource, { pinOverride })
        const validation = await validateResource(effective, assetPaths)

        state = await this.writeState(resource.id, {
          ...state,
          status: 'activating',
          pinOverride,
          validation,
          updatedAt: new Date().toISOString(),
        })
        return this.activate(effective, attemptId, attemptDirectory, validation)
      } catch (error) {
        if (abortController.signal.aborted || error?.message === 'PAUSED_BY_USER') {
          return this.writeState(resource.id, {
            ...await this.readState(resource.id),
            status: 'paused',
            failure: null,
            updatedAt: new Date().toISOString(),
          })
        }
        const failure = normalizeFailure(error)
        if (['corrupt', 'incomplete', 'incompatible'].includes(failure.code)) {
          await rm(attemptDirectory, { recursive: true, force: true })
          return this.writeState(resource.id, {
            ...await this.readState(resource.id),
            status: 'error',
            attemptId: null,
            progress: null,
            failure,
            updatedAt: new Date().toISOString(),
          })
        }
        if (failure.code === 'publisher-human-check' || failure.code === 'local-file-required') {
          const current = await this.readState(resource.id)
          failure.details = {
            ...failure.details,
            remainingFiles: remainingPublisherFiles(resource, current.progress),
          }
        }
        return this.fail(resource.id, failure.code, failure.message, failure.details)
      }
    })
  }

  async stagedPublisherProposal(resource, attemptDirectory, attemptId, lastModified, stagedAssets) {
    const downloadAssets = resource.assets.filter((candidate) => candidate.kind === 'download')
    const stagedPaths = new Map(downloadAssets.map((asset) => [asset.id, join(attemptDirectory, asset.name)]))
    const observed = await observeDownloadedAssets(resource, stagedPaths)
    const pin = await this.pinForDownloadedAssets(resource, stagedPaths, observed)
    return {
      stagedAt: new Date().toISOString(),
      attemptId,
      sourceVersion: lastModified ? proposedSourceVersion(lastModified, resource) : pin.sourceVersion,
      scope: pin.scope,
      validator: pin.validator,
      assets: stagedAssets,
    }
  }

  async pinForDownloadedAssets(resource, assetPaths, observed) {
    for (const asset of resource.assets.filter((candidate) => candidate.kind === 'download')) {
      const downloaded = observed.get(asset.id)
      if (!downloaded) throw acquisitionError('incomplete', `Missing ${asset.name}.`)
      if (assetPinsExactBytes(asset) && (downloaded.bytes !== asset.bytes || downloaded.sha256 !== asset.sha256)) {
        throw acquisitionError('corrupt', `${asset.name} no longer matches its pinned revision.`, {
          expected: asset.sha256,
          observed: downloaded.sha256,
        })
      }
    }

    const pin = {
      sourceVersion: proposedSourceVersion(null, resource),
      acceptedAt: new Date().toISOString(),
      scope: resource.scope,
      validator: resource.validator,
      assets: Object.fromEntries([...observed.entries()].map(([assetId, integrity]) => [assetId, integrity])),
    }
    const trial = resourceWithAcceptedPin(resource, { pinOverride: pin })
    try {
      await validateResource(trial, assetPaths)
      return pin
    } catch (error) {
      const adopted = await adoptDriftedStructure(resource, assetPaths, pin)
      if (!adopted) throw error
      await validateResource(resourceWithAcceptedPin(resource, { pinOverride: adopted }), assetPaths)
      return adopted
    }
  }

  async copyReviewedSourceIfAvailable(resource, asset, assetPath) {
    if (!asset.reviewedSource || !this.reviewedSourceRoot) return false
    const sourcePath = await resolveReviewedSourcePath(this.reviewedSourceRoot, asset.reviewedSource)
    if (!sourcePath) return false
    const sourceBytes = await fileSize(sourcePath)
    if (sourceBytes !== asset.bytes) {
      throw acquisitionError('incomplete', `${asset.name} local reviewed copy does not match its declared byte length.`, {
        expected: asset.bytes,
        observed: sourceBytes,
      })
    }
    const sourceSha256 = await hashFile(sourcePath)
    if (sourceSha256 !== asset.sha256) {
      throw acquisitionError('corrupt', `${asset.name} local reviewed copy does not match its reviewed checksum.`, {
        expected: asset.sha256,
        observed: sourceSha256,
      })
    }
    await mkdir(dirname(assetPath), { recursive: true })
    await assertManagedAssetPath(this.rootDirectory, 'attempts', assetPath)
    await copyFile(sourcePath, assetPath)
    if (await fileSize(assetPath) !== asset.bytes) {
      throw acquisitionError('incomplete', `${asset.name} local reviewed copy did not finish writing.`, {
        expected: asset.bytes,
        observed: await fileSize(assetPath),
      })
    }
    await this.updateAssetProgress(resource.id, asset.id, asset.bytes, asset.bytes, true)
    return true
  }

  // A failed restore or an unreadable saved record leaves the last activated copy on disk. Any
  // of its files that still match this asset's exact pin, by size and SHA-256, are copied into
  // the new attempt instead of being fetched again, so Try again can finish offline and never
  // sends the reader to a publisher's check for bytes this device already holds. The copy is
  // validated with every other file before activation, as a download would be.
  async copyInstalledAssetIfReusable(resource, asset, assetPath, activeManifest = undefined) {
    if (!Number.isSafeInteger(asset.bytes) || asset.bytes <= 0 || !/^[a-f0-9]{64}$/u.test(asset.sha256 ?? '')) return false
    let manifest = activeManifest
    if (manifest === undefined) {
      try {
        manifest = await this.readActiveManifest(resource.id)
      } catch {
        return false
      }
    }
    if (!manifest?.assets.some((installed) => installed.id === asset.id && installed.name === asset.name)) return false
    const recordedIntegrity = manifest.validation?.integrity?.find((row) => row.assetId === asset.id)
    if (recordedIntegrity && (recordedIntegrity.bytes !== asset.bytes || recordedIntegrity.sha256 !== asset.sha256)) return false
    const directory = `${manifest.directory}${sep}`
    const sourcePath = resolve(manifest.directory, asset.name)
    if (!sourcePath.startsWith(directory)) return false
    try {
      const status = await lstat(sourcePath)
      if (!status.isFile() || status.isSymbolicLink() || status.size !== asset.bytes) return false
      if (!(await realpath(sourcePath)).startsWith(directory)) return false
    } catch {
      return false
    }
    if (await hashFile(sourcePath) !== asset.sha256) return false
    await mkdir(dirname(assetPath), { recursive: true })
    await assertManagedAssetPath(this.rootDirectory, 'attempts', assetPath)
    await copyFile(sourcePath, assetPath)
    if (await fileSize(assetPath) !== asset.bytes || await hashFile(assetPath) !== asset.sha256) {
      await rm(assetPath, { force: true })
      return false
    }
    await this.updateAssetProgress(resource.id, asset.id, asset.bytes, asset.bytes, true)
    return true
  }

  async copyOfferedPublisherFile(resource, asset, assetPath, source) {
    await mkdir(dirname(assetPath), { recursive: true })
    await assertManagedAssetPath(this.rootDirectory, 'attempts', assetPath)
    const tempPath = `${assetPath}.${randomUUID()}.part`
    await assertManagedAssetPath(this.rootDirectory, 'attempts', tempPath)
    const hash = createHash('sha256')
    let downloadedBytes = 0
    const transferLimit = new Transform({
      transform: (chunk, _encoding, callback) => {
        downloadedBytes += chunk.length
        if (downloadedBytes > asset.bytes) {
          callback(acquisitionError('incomplete', `${asset.name} is larger than the reviewed publisher file.`, {
            expected: asset.bytes,
            observed: downloadedBytes,
          }))
          return
        }
        hash.update(chunk)
        callback(null, chunk)
      },
    })
    const writeFlags = fileConstants.O_WRONLY | fileConstants.O_CREAT | fileConstants.O_TRUNC | (fileConstants.O_NOFOLLOW ?? 0)
    try {
      await pipeline(source, transferLimit, createWriteStream(tempPath, { flags: writeFlags, mode: 0o600 }))
    } catch (error) {
      await rm(tempPath, { force: true })
      throw error
    }
    if (downloadedBytes !== asset.bytes) {
      await rm(tempPath, { force: true })
      throw acquisitionError('incomplete', `${asset.name} is not the reviewed publisher file.`, {
        expected: asset.bytes,
        observed: downloadedBytes,
      })
    }
    const digest = hash.digest('hex')
    if (digest !== asset.sha256) {
      await rm(tempPath, { force: true })
      throw acquisitionError('corrupt', `${asset.name} is not the reviewed publisher file.`, {
        expected: asset.sha256,
        observed: digest,
      })
    }
    await renameWithRetry(tempPath, assetPath)
    await this.updateAssetProgress(resource.id, asset.id, asset.bytes, asset.bytes, true)
    return digest
  }

  async offerPublisherFile(resourceId, fileName, source, { declaredBytes = null } = {}) {
    const resource = this.requireResource(resourceId)
    if (resource.delivery === 'live') {
      throw acquisitionError('incompatible', `${resource.title} is a live service and has no publisher file to copy.`)
    }
    if (!isReviewedAssetFileName(fileName)) {
      throw acquisitionError('incompatible', 'The chosen file name is not a reviewed publisher file for this resource.')
    }
    const asset = resource.assets.find((candidate) => candidate.kind === 'download' && candidate.name === fileName)
    if (!asset) {
      throw acquisitionError('incompatible', `${fileName} is not a reviewed publisher file for this resource.`)
    }
    if (!Number.isSafeInteger(asset.bytes) || asset.bytes <= 0 || !/^[a-f0-9]{64}$/u.test(asset.sha256 ?? '')) {
      throw acquisitionError('incompatible', `${asset.name} has no reviewed size and checksum to check.`)
    }
    if (declaredBytes !== null && declaredBytes !== asset.bytes) {
      throw acquisitionError('incomplete', `${asset.name} is not the reviewed publisher file.`, {
        expected: asset.bytes,
        observed: declaredBytes,
      })
    }

    return this.withLock(resourceId, async () => {
      const previous = await this.readState(resourceId)
      if (['queued', 'downloading', 'verifying', 'activating', 'indexing', 'removing'].includes(previous.status)) {
        throw acquisitionError('concurrent-operation', 'Another operation is already running for this resource.')
      }
      if (!['paused', 'error'].includes(previous.status)) {
        throw acquisitionError('incompatible', 'Choose the reviewed files after the resource asks for a local copy.')
      }
      const attemptId = isUuid(previous.attemptId) ? previous.attemptId : randomUUID()
      const attemptDirectory = join(await this.managedDirectory('attempts'), `${safeSegment(resource.id)}-${attemptId}`)
      await mkdir(attemptDirectory, { recursive: true })
      await this.verifiedAttemptDirectory(resource.id, attemptId)
      const assetPath = join(attemptDirectory, asset.name)
      if (previous.attemptId !== attemptId || !previous.progress) {
        await this.writeState(resourceId, {
          ...previous,
          attemptId,
          progress: catalogProgress(resource, previous.progress),
          updatedAt: new Date().toISOString(),
        })
      }
      await this.copyOfferedPublisherFile(resource, asset, assetPath, source)
      const current = await this.readState(resourceId)
      return this.writeState(resourceId, stateAfterPublisherCopy(
        current,
        remainingPublisherFiles(resource, current.progress),
      ))
    })
  }

  async offerPublisherFolder(resourceId, folderPath = null) {
    const resource = this.requireResource(resourceId)
    if (resource.delivery === 'live') {
      throw acquisitionError('incompatible', `${resource.title} is a live service and has no publisher file to copy.`)
    }
    const folder = await resolvePublisherFolder(folderPath)

    return this.withLock(resourceId, async () => {
      const previous = await this.readState(resourceId)
      if (['queued', 'downloading', 'verifying', 'activating', 'indexing', 'removing'].includes(previous.status)) {
        throw acquisitionError('concurrent-operation', 'Another operation is already running for this resource.')
      }
      if (!['paused', 'error'].includes(previous.status)) {
        throw acquisitionError('incompatible', 'Choose the reviewed files after the resource asks for a local copy.')
      }
      const attemptId = isUuid(previous.attemptId) ? previous.attemptId : randomUUID()
      const attemptDirectory = join(await this.managedDirectory('attempts'), `${safeSegment(resource.id)}-${attemptId}`)
      await mkdir(attemptDirectory, { recursive: true })
      await this.verifiedAttemptDirectory(resource.id, attemptId)
      if (previous.attemptId !== attemptId || !previous.progress) {
        await this.writeState(resourceId, {
          ...previous,
          attemptId,
          progress: catalogProgress(resource, previous.progress),
          updatedAt: new Date().toISOString(),
        })
      }

      const current = await this.readState(resourceId)
      const remaining = remainingPublisherFiles(resource, current.progress)
      const copied = []
      const missing = []
      for (const file of remaining) {
        const asset = resource.assets.find((candidate) => candidate.id === file.assetId)
        if (!asset) continue
        const sourcePath = join(folder, asset.name)
        if (!await publisherFolderFileReady(folder, sourcePath)) {
          missing.push(asset.name)
          continue
        }
        await this.copyOfferedPublisherFile(resource, asset, join(attemptDirectory, asset.name), createReadStream(sourcePath))
        copied.push(asset.name)
      }

      const next = await this.readState(resourceId)
      const remainingFiles = remainingPublisherFiles(resource, next.progress)
      const state = await this.writeState(resourceId, stateAfterPublisherCopy(next, remainingFiles, { copied, missing }))
      return { ...state, copied, missing }
    })
  }

  async acquireDownload(resource, asset, assetPath, signal, { activeManifest = undefined, preferReviewedSource = false } = {}) {
    if (!Number.isSafeInteger(asset.bytes) || asset.bytes <= 0) {
      throw acquisitionError('incompatible', `${asset.name} has no bounded reviewed transfer size.`)
    }
    await mkdir(dirname(assetPath), { recursive: true })
    await assertManagedAssetPath(this.rootDirectory, 'attempts', assetPath)
    let existingBytes = await fileSize(assetPath)
    const existingProgress = (await this.readState(resource.id)).progress?.assets
      ?.find((candidate) => candidate.assetId === asset.id)
    if (existingProgress?.complete && existingBytes > 0 && (
      asset.bytes === null
      || existingBytes === asset.bytes
      || !assetPinsExactBytes(asset)
    )) {
      return
    }
    if (await this.copyInstalledAssetIfReusable(resource, asset, assetPath, activeManifest)) return
    if ((preferReviewedSource || asset.preferReviewedSource) && await this.copyReviewedSourceIfAvailable(resource, asset, assetPath)) return
    if (asset.acquisition?.kind === 'bundled-showcase') {
      throw acquisitionError('incompatible', 'Showcase packs are not available in this release.')
    }
    if (asset.acquisition?.kind === 'nb-iiif-alto-bundle') {
      if (existingBytes > 0) await rm(assetPath, { force: true })
      await this.updateAssetProgress(resource.id, asset.id, 0, asset.bytes, false)
      return this.acquireNbIiifAltoBundle(resource, asset, assetPath, signal)
    }
    if (asset.acquisition?.kind === 'local-file') {
      if (existingBytes > 0) await rm(assetPath, { force: true })
      await this.updateAssetProgress(resource.id, asset.id, 0, asset.bytes, false)
      if (await this.copyReviewedSourceIfAvailable(resource, asset, assetPath)) return
      throw acquisitionError(
        'local-file-required',
        `${asset.name} is supplied as a reviewed local file. Put the exact file in Downloads, then choose Copy from Downloads.`,
        {
          fileName: asset.name,
          url: asset.url,
          expectedBytes: asset.bytes,
          expectedSha256: asset.sha256,
        },
      )
    }
    try {
      await this.transferFromReviewedSources(resource, asset, assetPath, signal)
      return
    } catch (error) {
      if (signal.aborted || error?.message === 'PAUSED_BY_USER') throw error
      const failure = normalizeFailure(error)
      if (
        canFallbackToReviewedAlternative(failure)
        && await this.copyReviewedSourceIfAvailable(resource, asset, assetPath)
      ) {
        return
      }
      throw error
    }
  }

  // Tries the pinned publisher URL, then each reviewed mirror of the same file in catalog order.
  // Every source is held to the one pin: the transfer is bounded by the pinned size, and the
  // staged file is hashed against the pinned SHA-256 before it can be activated. Only a source
  // that cannot be reached, asks a person to finish its own check, or redirects away to an
  // unapproved host (such as a maintenance page or CDN migration, rejected before following)
  // moves on to the next reviewed source; a private address or wrong size stops here.
  async transferFromReviewedSources(resource, asset, assetPath, signal) {
    const sourceUrls = reviewedSourceUrls(asset)
    let publisherError = null
    const mirrorFailures = []
    for (const [index, url] of sourceUrls.entries()) {
      try {
        await this.transferReviewedAsset(resource, asset, url, assetPath, await fileSize(assetPath), signal)
        return
      } catch (error) {
        if (signal.aborted || error?.message === 'PAUSED_BY_USER') throw error
        const failure = normalizeFailure(error)
        if (!canFallbackToReviewedAlternative(failure)) throw error
        if (index === 0) publisherError = error
        else mirrorFailures.push({ url, code: failure.code, message: failure.message })
      }
    }
    // The publisher's own answer is the one the reader can act on; what each mirror said is kept
    // with it.
    if (mirrorFailures.length > 0 && publisherError.resourceFailure) {
      publisherError.resourceFailure.details = { ...publisherError.resourceFailure.details, mirrors: mirrorFailures }
    }
    throw publisherError
  }

  async transferReviewedAsset(resource, asset, sourceUrl, assetPath, existingBytes, signal) {
    const headers = existingBytes > 0 ? { Range: `bytes=${existingBytes}-` } : {}
    let response
    let requestSignal = AbortSignal.any([signal, AbortSignal.timeout(this.downloadRequestTimeoutMs)])
    for (let attempt = 1; ; attempt += 1) {
      try {
        response = await this.fetchReviewedResponse(sourceUrl, {
          headers,
          signal: requestSignal,
        }, asset.allowedRedirectHosts ?? [])
      } catch (error) {
        if (signal.aborted) throw error
        if (error?.resourceFailure) throw error
        throw acquisitionError('source-unreachable', `${asset.name} could not be reached.`, { cause: String(error) })
      }
      // Publishers under load answer 429/503 with a Retry-After header (the
      // Wikimedia APIs throttle rapid multi-asset runs this way). A bounded
      // wait-and-retry keeps one throttled request from failing a long
      // acquisition; anything past the bound surfaces as the honest
      // source-unreachable error below.
      if ((response.status === 429 || response.status === 503) && attempt < 4 && !signal.aborted) {
        if (asset.reviewedSource && this.reviewedSourceRoot && await resolveReviewedSourcePath(this.reviewedSourceRoot, asset.reviewedSource).catch(() => null)) {
          break
        }
        const retryAfterSeconds = Number(response.headers.get('retry-after'))
        const waitMs = Math.min(
          Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? retryAfterSeconds * 1_000 : attempt * 10_000,
          60_000,
        )
        await cancelResponseBody(response)
        await new Promise((resolve) => setTimeout(resolve, waitMs))
        requestSignal = AbortSignal.any([signal, AbortSignal.timeout(this.downloadRequestTimeoutMs)])
        continue
      }
      break
    }

    if (existingBytes > 0 && response.status === 416) {
      await cancelResponseBody(response)
      await rm(assetPath, { force: true })
      existingBytes = 0
      try {
        requestSignal = AbortSignal.any([signal, AbortSignal.timeout(this.downloadRequestTimeoutMs)])
        response = await this.fetchReviewedResponse(sourceUrl, {
          signal: requestSignal,
        }, asset.allowedRedirectHosts ?? [])
      } catch (error) {
        if (signal.aborted) throw error
        if (error?.resourceFailure) throw error
        throw acquisitionError('source-unreachable', `${asset.name} could not restart after the source rejected its saved range.`, { cause: String(error) })
      }
    }
    await rejectUnlessCompletedFile(response, asset, { allowPartial: existingBytes > 0 })
    if (!response.body) await rejectResponse(response, acquisitionError('source-unreachable', `${asset.name} returned no response body.`))

    const exactBytes = assetPinsExactBytes(asset)
    const boundBytes = exactBytes ? asset.bytes : publisherSnapshotBoundBytes(asset)
    const resumed = existingBytes > 0 && response.status === 206
    if (resumed) {
      try {
        if (exactBytes) validateContentRange(response.headers.get('content-range'), existingBytes, asset.bytes)
        else validateMutableContentRange(response.headers.get('content-range'), existingBytes, boundBytes)
      } catch (error) {
        await rejectResponse(response, error)
      }
    }
    if (existingBytes > 0 && !resumed) {
      await rm(assetPath, { force: true })
      existingBytes = 0
    }

    const responseBytes = numberHeader(response.headers.get('content-length'))
    const totalBytes = exactBytes
      ? asset.bytes
      : (responseBytes === null ? null : existingBytes + responseBytes)
    if (responseBytes !== null && existingBytes + responseBytes > boundBytes) {
      await rejectResponse(response, acquisitionError('incompatible', `${asset.name} exceeds its reviewed transfer size.`))
    }
    const progressStream = Readable.fromWeb(response.body)
    let downloadedBytes = existingBytes
    let lastPersisted = 0
    const transferLimit = new Transform({
      transform: (chunk, _encoding, callback) => {
        downloadedBytes += chunk.length
        if (downloadedBytes > boundBytes) {
          callback(acquisitionError('incompatible', `${asset.name} exceeded its reviewed transfer size.`))
          return
        }
        const now = Date.now()
        if (now - lastPersisted > 1_500) {
          lastPersisted = now
          this.queueAssetProgress(resource.id, asset.id, downloadedBytes, totalBytes ?? boundBytes)
        }
        callback(null, chunk)
      },
    })
    const writeFlags = fileConstants.O_WRONLY | fileConstants.O_CREAT | (resumed ? fileConstants.O_APPEND : fileConstants.O_TRUNC) | (fileConstants.O_NOFOLLOW ?? 0)
    // Re-verify containment immediately before opening the write stream. The reviewed
    // download above can take minutes, so the earlier assertManagedAssetPath check would be
    // stale by the time bytes are written; a directory/junction swap during that window
    // could otherwise redirect the write outside managed storage. This closes the large
    // fetch-duration window. On Windows O_NOFOLLOW is a no-op and there is no openat(2), so
    // the residual race between this realpath check and the open() inside createWriteStream
    // remains irreducible for a local actor that can already write the managed data root.
    await assertManagedAssetPath(this.rootDirectory, 'attempts', assetPath)
    try {
      await pipeline(progressStream, transferLimit, createWriteStream(assetPath, { flags: writeFlags, mode: 0o600 }))
    } catch (error) {
      if (error?.resourceFailure || signal.aborted) throw error
      if (requestSignal.aborted) {
        throw acquisitionError('source-unreachable', `${asset.name} exceeded the bounded transfer time.`, { cause: String(error) })
      }
      throw error
    }
    await this.flushAssetProgress(resource.id)
    await this.updateAssetProgress(resource.id, asset.id, downloadedBytes, totalBytes, true)

    if (exactBytes && downloadedBytes !== asset.bytes) {
      throw acquisitionError('incomplete', `${asset.name} ended before its declared byte length.`, {
        expected: asset.bytes,
        observed: downloadedBytes,
      })
    }
    if (!exactBytes && responseBytes !== null && downloadedBytes !== existingBytes + responseBytes) {
      throw acquisitionError('incomplete', `${asset.name} ended before its declared byte length.`, {
        expected: existingBytes + responseBytes,
        observed: downloadedBytes,
      })
    }
  }

  async acquireNbIiifAltoBundle(resource, asset, assetPath, signal) {
    const contract = asset.acquisition
    if (!Number.isSafeInteger(contract.manifestBytes) || contract.manifestBytes <= 0
      || !/^[a-f0-9]{64}$/u.test(contract.manifestSha256 ?? '')
      || !Number.isSafeInteger(contract.expectedCanvases) || contract.expectedCanvases <= 0
      || !Number.isSafeInteger(contract.expectedAltoPages) || contract.expectedAltoPages <= 0
      || typeof contract.altoHost !== 'string' || !contract.altoHost
      || typeof contract.altoPathPrefix !== 'string' || !contract.altoPathPrefix.startsWith('/')) {
      throw acquisitionError('incompatible', `${asset.name} has an invalid reviewed book-download contract.`)
    }

    const request = async (url, maximumBytes, label, requestSignal = signal) => {
      for (let attempt = 1; ; attempt += 1) {
        const timeoutSignal = AbortSignal.any([requestSignal, AbortSignal.timeout(this.downloadRequestTimeoutMs)])
        let response
        try {
          response = await this.fetchReviewedResponse(url, { signal: timeoutSignal }, [])
        } catch (error) {
          if (requestSignal.aborted || error?.resourceFailure) throw error
          throw acquisitionError('source-unreachable', `${label} could not be reached.`, { cause: String(error) })
        }
        if ((response.status === 429 || response.status === 503) && attempt < 4 && !requestSignal.aborted) {
          const retryAfterSeconds = Number(response.headers.get('retry-after'))
          const waitMs = Math.min(
            Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? retryAfterSeconds * 1_000 : attempt * 2_000,
            30_000,
          )
          await cancelResponseBody(response)
          await new Promise((resolveWaiter) => setTimeout(resolveWaiter, waitMs))
          continue
        }
        if (!response.ok) await rejectResponse(response, acquisitionError('source-unreachable', `${label} returned HTTP ${response.status}.`))
        return readBoundedResponseBytes(response, maximumBytes, label)
      }
    }

    const manifestBytes = await request(asset.url, contract.manifestBytes, `${asset.name} book list`)
    if (manifestBytes.length !== contract.manifestBytes) {
      throw acquisitionError('incomplete', `${asset.name} book list ended before its reviewed size.`, {
        expected: contract.manifestBytes,
        observed: manifestBytes.length,
      })
    }
    const manifestSha256 = createHash('sha256').update(manifestBytes).digest('hex')
    if (manifestSha256 !== contract.manifestSha256) {
      throw acquisitionError('corrupt', `${asset.name} book list changed since it was reviewed.`, {
        expected: contract.manifestSha256,
        observed: manifestSha256,
      })
    }

    let manifest
    try {
      manifest = JSON.parse(manifestBytes.toString('utf8'))
    } catch {
      throw acquisitionError('incompatible', `${asset.name} book list is not readable JSON.`)
    }
    const canvases = manifest?.sequences?.[0]?.canvases
    if (!Array.isArray(canvases) || canvases.length !== contract.expectedCanvases) {
      throw acquisitionError('incompatible', `${asset.name} book list has an unexpected page count.`)
    }
    const pages = canvases.flatMap((canvas) => {
      const altoUrl = canvas?.['@seeAlso']?.['@id']
      if (typeof altoUrl !== 'string') return []
      let parsed
      try {
        parsed = new URL(altoUrl)
      } catch {
        throw acquisitionError('incompatible', `${asset.name} contains an invalid text-page address.`)
      }
      if (parsed.protocol !== 'https:' || parsed.hostname !== contract.altoHost
        || !parsed.pathname.startsWith(contract.altoPathPrefix) || parsed.username || parsed.password) {
        throw acquisitionError('incompatible', `${asset.name} contains an unreviewed text-page address.`)
      }
      return [{
        canvasId: canvas?.['@id'],
        label: String(canvas?.label ?? ''),
        altoUrl,
      }]
    })
    if (pages.length !== contract.expectedAltoPages
      || pages.some((page) => typeof page.canvasId !== 'string' || !page.canvasId)) {
      throw acquisitionError('incompatible', `${asset.name} book list has an unexpected text-page count.`)
    }

    const altos = new Array(pages.length)
    const localAbort = new AbortController()
    const bundleSignal = AbortSignal.any([signal, localAbort.signal])
    let cursor = 0
    let completedPages = 0
    let firstFailure = null
    const maximumPageBytes = 1_000_000
    const workers = Array.from({ length: Math.min(6, pages.length) }, async () => {
      while (!bundleSignal.aborted) {
        const index = cursor
        cursor += 1
        if (index >= pages.length) return
        try {
          const bytes = await request(pages[index].altoUrl, maximumPageBytes, `${asset.name} text page ${index + 1}`, bundleSignal)
          altos[index] = bytes.toString('utf8')
          completedPages += 1
          this.queueAssetProgress(
            resource.id,
            asset.id,
            Math.min(asset.bytes - 1, Math.floor(asset.bytes * completedPages / pages.length)),
            asset.bytes,
          )
        } catch (error) {
          firstFailure ??= error
          localAbort.abort()
          return
        }
      }
    })
    await Promise.all(workers)
    if (firstFailure) throw firstFailure
    if (signal.aborted) throw new Error('PAUSED_BY_USER')

    const lines = [JSON.stringify({
      format: 'memex-nb-alto-v1',
      manifestUrl: asset.url,
      manifestSha256,
      title: manifest.label,
      license: manifest.license,
      canvases: canvases.length,
      altoPages: pages.length,
    })]
    for (let index = 0; index < pages.length; index += 1) {
      lines.push(JSON.stringify({ ...pages[index], alto: altos[index] }))
    }
    const bundle = Buffer.from(`${lines.join('\n')}\n`, 'utf8')
    if (bundle.length !== asset.bytes) {
      throw acquisitionError('incomplete', `${asset.name} did not match its reviewed complete-book size.`, {
        expected: asset.bytes,
        observed: bundle.length,
      })
    }
    const bundleSha256 = createHash('sha256').update(bundle).digest('hex')
    if (bundleSha256 !== asset.sha256) {
      throw acquisitionError('corrupt', `${asset.name} did not match its reviewed complete-book copy.`, {
        expected: asset.sha256,
        observed: bundleSha256,
      })
    }

    await assertManagedAssetPath(this.rootDirectory, 'attempts', assetPath)
    const flags = fileConstants.O_WRONLY | fileConstants.O_CREAT | fileConstants.O_TRUNC | (fileConstants.O_NOFOLLOW ?? 0)
    const handle = await open(assetPath, flags, 0o600)
    try {
      await handle.writeFile(bundle)
    } finally {
      await handle.close()
    }
    await this.flushAssetProgress(resource.id)
    await this.updateAssetProgress(resource.id, asset.id, bundle.length, asset.bytes, true)
  }

  // Reviewed sources normally may not redirect at all. A source whose asset
  // declares allowedRedirectHosts (for example Harvard Dataverse handing off to
  // its S3 bucket, or Internet Archive choosing a rotating *.archive.org mirror)
  // may follow a bounded number of HTTPS hops onto exactly those hosts. A leading
  // "*." permits real subdomains only, with a hostname-label boundary, so a value
  // such as "*.archive.org" never accepts "archive.org.attacker.example". Content
  // integrity remains pinned by the asset's SHA-256 and byte count regardless of
  // which reviewed host served the bytes.
  async fetchReviewedResponse(url, options = {}, allowedRedirectHosts = []) {
    const maximumRedirects = 3
    let currentUrl = url
    for (let hop = 0; ; hop += 1) {
      const response = await this.fetchNetworkResponse(currentUrl, options)
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        let next = null
        try {
          next = location ? new URL(location, currentUrl) : null
        } catch {
          next = null
        }
        const approved = next !== null
          && next.protocol === 'https:'
          && !next.username && !next.password
          && redirectHostApproved(next.hostname, allowedRedirectHosts)
          && hop < maximumRedirects
        if (!approved) {
          await rejectResponse(response, acquisitionError('incompatible', 'The reviewed source attempted an unapproved redirect.', {
            location,
            url: currentUrl,
          }))
        }
        await cancelResponseBody(response)
        currentUrl = next.href
        continue
      }
      if (response.url) {
        const requested = new URL(currentUrl)
        const observed = new URL(response.url)
        if (observed.href !== requested.href) {
          await rejectResponse(response, acquisitionError('incompatible', 'The reviewed source response escaped its pinned URL.', { requested: currentUrl, observed: response.url }))
        }
      }
      return response
    }
  }

  async fetchNetworkResponse(url, options = {}) {
    const target = await resolveReviewedNetworkTarget(url, this.lookup, options.signal)
    // A descriptive User-Agent: several reviewed publishers (Wikimedia in
    // particular) rate-limit anonymous default agents far more aggressively,
    // which turned multi-asset acquisitions into avoidable mid-install errors.
    const withAgent = {
      ...options,
      headers: { 'user-agent': 'Minnex.Study/0.8 (local-first study application; pinned resource acquisition)', ...options.headers },
      redirect: 'manual',
    }
    return this.usesPinnedTransport
      ? pinnedHttpsFetch(url, withAgent, target)
      : this.fetch(url, withAgent)
  }

  async verifyLiveService(resource) {
    return this.withLock(resource.id, async () => {
      await this.writeState(resource.id, {
        ...await this.readState(resource.id),
        status: 'checking',
        activeVersion: null,
        installedAt: null,
        attemptId: null,
        progress: null,
        failure: null,
        updatedAt: new Date().toISOString(),
      })

      let response
      try {
        response = await this.fetchNetworkResponse(resource.validator.tileJsonUrl, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(this.liveRequestTimeoutMs),
        })
        try {
          assertExactHttpsResponse(resource.validator.tileJsonUrl, response, resource.validator.tileHost)
        } catch (error) {
          await rejectResponse(response, error)
        }
      } catch (error) {
        if (error?.resourceFailure) throw error
        throw acquisitionError('source-unreachable', 'OpenHistoricalMap TileJSON could not be reached.', { cause: String(error) })
      }
      if (!response.ok) {
        await rejectResponse(response, acquisitionError('source-unreachable', `OpenHistoricalMap TileJSON returned HTTP ${response.status}.`))
      }

      let metadata
      try {
        metadata = await readBoundedJsonResponse(response, 1_000_000)
      } catch (error) {
        if (error?.resourceFailure) throw error
        throw acquisitionError('incompatible', 'OpenHistoricalMap returned invalid TileJSON.', { cause: String(error) })
      }
      const tileTemplate = metadata.tiles?.find((candidate) => typeof candidate === 'string')
      validateLiveTileTemplate(resource, metadata)
      const tileChecks = tileTemplate ? await Promise.all(resource.validator.tileChecks.map(async (sample) => {
          const url = tileTemplate
            .replace('{z}', String(sample.zoom))
            .replace('{x}', String(sample.x))
            .replace('{y}', String(sample.y))
          let tileResponse
          try {
            tileResponse = await this.fetchNetworkResponse(url, {
              signal: AbortSignal.timeout(this.liveRequestTimeoutMs),
            })
            try {
              assertExactHttpsResponse(url, tileResponse, resource.validator.tileHost)
            } catch (error) {
              await rejectResponse(tileResponse, error)
            }
          } catch (error) {
            if (error?.resourceFailure) throw error
            throw acquisitionError('source-unreachable', `OpenHistoricalMap ${sample.scale} tile could not be reached.`, { cause: String(error) })
          }
          // Measure the ACTUAL streamed body, not the Content-Length header: the official tile
          // CDN serves tiles chunked with no Content-Length at all (observed live 2026-07-19),
          // so header-based measurement scored a healthy 4.8MB overview tile as 0 bytes and
          // failed the whole availability check. Counting real bytes is also the stronger
          // validation -- a 200 with an empty body stays an honest failure. The per-tile read is
          // bounded at 8 MiB (the largest observed sample is ~4.8 MiB) so the four concurrent
          // sample checks together can never hold more than ~32 MiB; bytes beyond the bound
          // still count as a healthy non-empty tile and the remainder is cancelled, not read.
          let observedBytes = 0
          if (tileResponse.ok && tileResponse.body) {
            // Destroying the Node-side Readable is the reliable teardown once fromWeb has locked
            // the web stream (a direct body.cancel() on a locked stream throws and is swallowed);
            // destroy propagates cancellation through the adapter.
            const tileStream = Readable.fromWeb(tileResponse.body)
            try {
              for await (const chunk of tileStream) {
                observedBytes += chunk.length
                if (observedBytes > 8_388_608) {
                  tileStream.destroy()
                  break
                }
              }
            } catch (error) {
              tileStream.destroy()
              throw acquisitionError('source-unreachable', `OpenHistoricalMap ${sample.scale} tile stream failed mid-read.`, { cause: String(error) })
            }
          } else {
            await cancelResponseBody(tileResponse)
          }
          return {
            ...sample,
            ok: tileResponse.ok,
            status: tileResponse.status,
            contentType: tileResponse.headers.get('content-type') ?? '',
            contentLength: observedBytes,
            url,
          }
        })) : []

      const validation = {
        ...validateLiveVectorService(resource, metadata, tileChecks),
        checkedAt: new Date().toISOString(),
      }
      return this.writeState(resource.id, {
        ...await this.readState(resource.id),
        status: 'online',
        activeVersion: null,
        installedAt: null,
        attemptId: null,
        progress: null,
        validation,
        failure: null,
        updatedAt: validation.checkedAt,
      })
    })
  }

  async activate(resource, attemptId, attemptDirectory, validation) {
    const previousManifest = await this.readActiveManifest(resource.id)
    const previousState = await this.readState(resource.id)
    // Re-verify the staged attempt directory identity immediately before promoting it, so a
    // junction/directory swap after validation cannot redirect the rename target outside
    // managed storage.
    const attemptsDirectory = await this.managedDirectory('attempts')
    const attemptStatus = await lstat(attemptDirectory)
    if (!attemptStatus.isDirectory() || attemptStatus.isSymbolicLink()) {
      throw acquisitionError('incompatible', 'The staged acquisition attempt is not a managed regular directory.')
    }
    const verifiedAttempt = await realpath(attemptDirectory)
    if (dirname(verifiedAttempt) !== attemptsDirectory) {
      throw acquisitionError('incompatible', 'The staged acquisition attempt escapes managed storage before activation.')
    }
    await removeRetiredManagedAssets(resource, resource.publishedVersion, verifiedAttempt, { requireReviewedIntegrity: false })
    await removeInterruptedCopies(resource, verifiedAttempt)
    const packDirectory = await this.publishPack(resource, resource.publishedVersion, resource.assets.filter((asset) => asset.kind === 'download'), validation, verifiedAttempt)
    const versionDirectory = await this.verifiedVersionDirectory(resource.id, packDirectory)
    await rm(verifiedAttempt, { recursive: true, force: true })
    const installedAt = new Date().toISOString()
    const manifest = {
      format: 'memex-study-data-pack',
      version: 1,
      resourceId: resource.id,
      sourceUrl: resource.sourceUrl,
      sourceVersion: resource.publishedVersion,
      reviewedVersion: resource.reviewedVersion,
      rights: resource.rights,
      attribution: resource.attribution,
      scope: resource.scope,
      installedAt,
      directory: packDirectory,
      assets: resource.assets.filter((asset) => asset.kind === 'download').map(({ id, kind, name }) => ({ id, kind, name })),
      validation,
    }
    await this.writeActiveManifest(resource.id, manifest)
    try {
      await this.writeState(resource.id, processingState(previousState, resource, installedAt, validation, 'install'))
      const state = await this.finishProcessing(resource, 'install')
      // The new bytes are valid even when the local finishing step failed. Keeping the
      // active version lets Retry rebuild the local index without downloading everything
      // again; older versions can therefore be retired once activation itself succeeded.
      // Retiring them is housekeeping: a busy store or a held file never undoes the install.
      await this.removeResourceVersions(resource.id, versionDirectory)
        .catch((error) => console.warn(`An older version of ${resource.title} stays for now: ${error.message}`))
      if (resource.tierGroup && state.status === 'installed') {
        const siblings = this.catalog().filter((candidate) => (
          candidate.id !== resource.id && candidate.tierGroup === resource.tierGroup
        ))
        for (const sibling of siblings) {
          const siblingState = await this.readState(sibling.id).catch(() => null)
          if (siblingState?.activeVersion) {
            await this.remove(sibling.id, { confirmDependencies: true })
              .catch((error) => console.warn(`Previous tier ${sibling.title} stays for now: ${error.message}`))
          }
        }
      }
      return state
    } catch (error) {
      if (previousManifest) {
        const { storedDirectory, ...stored } = previousManifest
        await this.writeActiveManifest(resource.id, { ...stored, directory: storedDirectory })
        await this.restorePack(resource, previousManifest, versionDirectory)
      } else {
        await this.removeActiveManifest(resource.id)
        await removeResourcePack(this.packStoreRoot, resource.id)
      }
      throw error
    }
  }

  // The validated files of a version become a pack in the shared store.
  async publishPack(resource, version, assets, validation, directory) {
    const integrity = new Map(validation.integrity.map((row) => [row.assetId, row]))
    const files = assets.map((asset) => ({
      name: asset.name,
      url: asset.url,
      bytes: integrity.get(asset.id).bytes,
      sha256: integrity.get(asset.id).sha256,
    }))
    const acceptances = this.catalogRegistry?.licenseAcceptancesPath
      ? { file: this.catalogRegistry.licenseAcceptancesPath }
      : undefined
    return publishResourcePack(this.packStoreRoot, packManifest(resource, version, files), directory, { acceptances })
  }

  // After a failed update the version the reader had is the active pack again, and the new one goes.
  async restorePack(resource, previousManifest, failedDirectory) {
    if (!previousManifest.storedDirectory.startsWith(PACK_DIRECTORY_PREFIX)) {
      await removeResourcePack(this.packStoreRoot, resource.id)
      return
    }
    const folder = previousManifest.storedDirectory.slice(PACK_DIRECTORY_PREFIX.length)
    const manifest = JSON.parse(await readFile(join(previousManifest.directory, MANIFEST_FILE), 'utf8'))
    await restoreResourcePack(this.packStoreRoot, resource.id, manifest.version, packDigest(manifest.files), folder)
    if (resolve(failedDirectory) !== resolve(previousManifest.directory)) await rm(failedDirectory, { recursive: true, force: true })
  }

  // Versions installed before the shared store move into it once, at start. A resource that cannot
  // move stays readable where it is and tries again at the next start.
  async movePrivateVersionsToPackStore() {
    const activeDirectory = await this.managedDirectory('active')
    for (const entry of await readdir(activeDirectory)) {
      if (!entry.endsWith('.json')) continue
      const manifest = await readBoundedJsonFile(join(activeDirectory, entry), 1_000_000).catch(() => null)
      const resource = manifest ? this.findResource(manifest.resourceId) : null
      if (!resource || resource.trustTier === 'local' || typeof manifest.directory !== 'string' || manifest.directory.startsWith(PACK_DIRECTORY_PREFIX)) continue
      try {
        const directory = await this.verifiedVersionDirectory(resource.id, manifest.directory)
        const assets = manifest.assets.map((asset) => ({ ...asset, url: resource.assets.find((candidate) => candidate.id === asset.id)?.url }))
        const stored = await this.publishPack(resource, manifest.sourceVersion, assets, manifest.validation, directory)
        await this.writeActiveManifest(resource.id, { ...manifest, directory: stored })
        await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
      } catch (error) {
        console.warn(`${resource.title} stays in its private folder for now: ${error.message}`)
      }
    }
  }

  async updateAssetProgress(resourceId, assetId, completedBytes, totalBytes, complete = false) {
    await this.updateState(resourceId, (state) => {
      const assets = (state.progress?.assets ?? []).map((asset) => asset.assetId === assetId
        ? { ...asset, completedBytes, totalBytes, complete }
        : asset)
      const completed = assets.reduce((sum, asset) => sum + asset.completedBytes, 0)
      const knownTotal = assets.every((asset) => asset.totalBytes !== null)
        ? assets.reduce((sum, asset) => sum + asset.totalBytes, 0)
        : null
      return {
        ...state,
        progress: { assets, completedBytes: completed, totalBytes: knownTotal },
        updatedAt: new Date().toISOString(),
      }
    })
  }

  queueAssetProgress(resourceId, assetId, completedBytes, totalBytes) {
    let tracker = this.progressUpdates.get(resourceId)
    if (!tracker) {
      tracker = { pending: null, running: null }
      this.progressUpdates.set(resourceId, tracker)
    }
    tracker.pending = { assetId, completedBytes, totalBytes }
    if (tracker.running) return
    tracker.running = (async () => {
      while (tracker.pending) {
        const update = tracker.pending
        tracker.pending = null
        await this.updateAssetProgress(resourceId, update.assetId, update.completedBytes, update.totalBytes)
      }
    })().finally(() => {
      tracker.running = null
      if (!tracker.pending) this.progressUpdates.delete(resourceId)
    })
    tracker.running.catch(() => undefined)
  }

  async flushAssetProgress(resourceId) {
    while (this.progressUpdates.get(resourceId)?.running) {
      await this.progressUpdates.get(resourceId).running
    }
  }

  async fail(resourceId, code, message, details = {}) {
    return this.updateState(resourceId, (state) => ({
      ...state,
      status: 'error',
      failure: { code, message, details },
      updatedAt: new Date().toISOString(),
    }))
  }

  async markUnavailable(resourceId, code, message, details = {}) {
    return this.updateState(resourceId, (state) => ({
      ...state,
      status: 'unavailable',
      activeVersion: null,
      installedAt: null,
      attemptId: null,
      progress: null,
      failure: { code, message, details },
      updatedAt: new Date().toISOString(),
    }))
  }

  async writeState(resourceId, state) {
    const normalized = withResourcePhase(state)
    const previousWrite = (this.stateWrites.get(resourceId) ?? Promise.resolve()).catch(() => undefined)
    const nextWrite = previousWrite.then(() => this.writeStateJson(resourceId, normalized))
    this.stateWrites.set(resourceId, nextWrite)
    try {
      await nextWrite
      return normalized
    } finally {
      if (this.stateWrites.get(resourceId) === nextWrite) this.stateWrites.delete(resourceId)
    }
  }

  async updateState(resourceId, update) {
    const previousWrite = (this.stateWrites.get(resourceId) ?? Promise.resolve()).catch(() => undefined)
    const nextWrite = previousWrite.then(async () => {
      const state = withResourcePhase(update(await this.readStateFile(resourceId)))
      await this.writeStateJson(resourceId, state)
      return state
    })
    this.stateWrites.set(resourceId, nextWrite)
    try {
      return await nextWrite
    } finally {
      if (this.stateWrites.get(resourceId) === nextWrite) this.stateWrites.delete(resourceId)
    }
  }

  async writeStateJson(resourceId, state) {
    const normalized = withResourcePhase(state)
    if (!isResourceState(normalized, resourceId)) throw acquisitionError('incompatible', 'The resource state does not match the strict persisted schema.')
    // Phase is a display-friendly value derived from the durable status. Keep it in API
    // responses, but not in the file, so an older Memex.Study process can still read state
    // written by a newer one while both versions agree on the underlying status.
    const { phase: _phase, ...persisted } = normalized.progress
      ? { ...normalized, progress: normalizeProgress(normalized.progress) }
      : normalized
    const stateDirectory = await this.managedDirectory('state')
    return atomicWriteJson(join(stateDirectory, `${safeSegment(resourceId)}.json`), persisted)
  }

  async writeActiveManifest(resourceId, manifest) {
    if (!isActiveManifest(manifest, resourceId)) throw acquisitionError('incompatible', 'The active resource manifest does not match the strict persisted schema.')
    const activeDirectory = await this.managedDirectory('active')
    return atomicWriteJson(join(activeDirectory, `${safeSegment(resourceId)}.json`), manifest, { durable: true })
  }

  async removeActiveManifest(resourceId) {
    const activeDirectory = await this.managedDirectory('active')
    await rm(join(activeDirectory, `${safeSegment(resourceId)}.json`), { force: true })
  }

  async withLock(resourceId, operation) {
    const previous = (this.inProcessLocks.get(resourceId) ?? Promise.resolve()).catch(() => undefined)
    let releaseLock
    const current = new Promise((resolveLock) => { releaseLock = resolveLock })
    const tail = previous.then(() => current)
    this.inProcessLocks.set(resourceId, tail)
    try {
      await previous
      return await this.withFileLock(resourceId, operation)
    } finally {
      releaseLock()
      if (this.inProcessLocks.get(resourceId) === tail) this.inProcessLocks.delete(resourceId)
    }
  }

  async withFileLock(resourceId, operation) {
    const locksDirectory = await this.managedDirectory('locks')
    const lockPath = join(locksDirectory, `${safeSegment(resourceId)}.lock`)
    const flags = fileConstants.O_WRONLY | fileConstants.O_CREAT | fileConstants.O_EXCL | (fileConstants.O_NOFOLLOW ?? 0)
    let lock = null
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        lock = await open(lockPath, flags, 0o600)
        break
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
        const lockStatus = await lstat(lockPath).catch((statError) => {
          if (statError.code === 'ENOENT') return null
          throw statError
        })
        if (!lockStatus) continue
        const owner = await readLockOwner(lockPath)
        const ownerPid = Number.isSafeInteger(owner?.pid) && owner.pid > 0 ? owner.pid : null
        if (ownerPid !== null) {
          if (processIsRunning(ownerPid)) {
            throw acquisitionError('concurrent-operation', 'Another Minnex Study process is already changing this resource.', owner)
          }
        } else if (Date.now() - lockStatus.mtimeMs < 30_000) {
          throw acquisitionError('concurrent-operation', 'Another Minnex Study process is already changing this resource.', isRecord(owner) ? owner : {})
        }
        const confirmStatus = await lstat(lockPath).catch((statError) => {
          if (statError.code === 'ENOENT') return null
          throw statError
        })
        if (!confirmStatus || confirmStatus.mtimeMs !== lockStatus.mtimeMs || confirmStatus.ino !== lockStatus.ino || confirmStatus.size !== lockStatus.size) {
          continue
        }
        await unlink(lockPath).catch((unlinkError) => {
          if (unlinkError.code !== 'ENOENT') throw unlinkError
        })
      }
    }
    if (!lock) {
      throw acquisitionError('concurrent-operation', 'Another Minnex Study process is already changing this resource.')
    }

    try {
      await lock.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }))
      await lock.sync()
      return await operation()
    } finally {
      await lock.close().catch(() => undefined)
      await rm(lockPath, { force: true }).catch(() => undefined)
    }
  }

  statePath(resourceId) {
    return join(this.rootDirectory, 'state', `${safeSegment(resourceId)}.json`)
  }

  activePath(resourceId) {
    return join(this.rootDirectory, 'active', `${safeSegment(resourceId)}.json`)
  }

  // Validates that the application-data root itself is a real, non-symlink directory (not
  // a symlink/junction someone planted at the root path), independent of and before any
  // of its managed subdirectories are inspected or created. Shared by initialize() (called
  // first, before any managed subdirectory is created) and managedDirectory() (which needs
  // the same identity guarantee plus the resolved root path for its own containment check).
  async verifiedRootDirectory() {
    const rootStatus = await lstat(this.rootDirectory)
    if (!rootStatus.isDirectory() || rootStatus.isSymbolicLink()) {
      throw acquisitionError('incompatible', 'The application-data root is not a managed regular directory.')
    }
    return realpath(this.rootDirectory)
  }

  async managedDirectory(name) {
    const actualRoot = await this.verifiedRootDirectory()
    const directoryPath = join(this.rootDirectory, name)
    const directoryStatus = await lstat(directoryPath)
    if (!directoryStatus.isDirectory() || directoryStatus.isSymbolicLink()) {
      throw acquisitionError('incompatible', `The managed ${name} root is not a regular directory.`)
    }
    const actualDirectory = await realpath(directoryPath)
    if (dirname(actualDirectory) !== actualRoot) {
      throw acquisitionError('incompatible', `The managed ${name} root escapes the application-data directory.`)
    }
    return actualDirectory
  }

  managedVersionDirectory(resourceId, directory) {
    if (typeof directory !== 'string') {
      throw acquisitionError('incompatible', 'The active resource manifest has no managed version directory.')
    }
    const versionsRoot = resolve(this.rootDirectory, 'versions')
    const expectedPrefix = `${safeSegment(resourceId)}-`
    const resolvedDirectory = basename(directory) === directory
      ? resolve(versionsRoot, directory)
      : resolve(directory)
    if (!resolvedDirectory.startsWith(`${versionsRoot}${sep}`) || !basename(resolvedDirectory).startsWith(expectedPrefix)) {
      throw acquisitionError('incompatible', 'The active resource manifest points outside the managed versions directory.')
    }
    return resolvedDirectory
  }

  async verifiedPackDirectory(resourceId, directory) {
    const folder = directory.slice(PACK_DIRECTORY_PREFIX.length)
    const segments = folder.split('/')
    if (segments.length !== 2 || segments[0] !== resourceId || !/^[0-9A-Za-z][0-9A-Za-z._+-]*$/u.test(segments[1]) || segments[1].includes('..')) {
      throw acquisitionError('incompatible', 'The active resource manifest names a folder outside its pack.')
    }
    const resolvedDirectory = resolve(this.packStoreRoot, ...segments)
    const directoryStatus = await lstat(resolvedDirectory)
    if (!directoryStatus.isDirectory() || directoryStatus.isSymbolicLink()) {
      throw acquisitionError('incompatible', 'The active resource directory is not a regular pack folder.')
    }
    const actualRoot = await realpath(this.packStoreRoot)
    const actualDirectory = await realpath(resolvedDirectory)
    if (!actualDirectory.startsWith(`${actualRoot}${sep}`)) {
      throw acquisitionError('incompatible', 'The active resource directory resolves outside the pack store.')
    }
    return actualDirectory
  }

  async verifiedVersionDirectory(resourceId, directory) {
    if (typeof directory === 'string' && directory.startsWith(PACK_DIRECTORY_PREFIX)) return this.verifiedPackDirectory(resourceId, directory)
    const resolvedDirectory = this.managedVersionDirectory(resourceId, directory)
    const versionsDirectory = await this.managedDirectory('versions')
    const directoryStatus = await lstat(resolvedDirectory)
    if (!directoryStatus.isDirectory() || directoryStatus.isSymbolicLink()) {
      throw acquisitionError('incompatible', 'The active resource directory is not a managed regular directory.')
    }
    const actualDirectory = await realpath(resolvedDirectory)
    if (!actualDirectory.startsWith(`${versionsDirectory}${sep}`)) {
      throw acquisitionError('incompatible', 'The active resource directory resolves outside the managed versions directory.')
    }
    return actualDirectory
  }

  async verifiedAttemptDirectory(resourceId, attemptId) {
    if (!isUuid(attemptId)) throw acquisitionError('incompatible', 'The saved acquisition attempt identifier is invalid.')
    const attemptsDirectory = await this.managedDirectory('attempts')
    const expectedDirectory = resolve(attemptsDirectory, `${safeSegment(resourceId)}-${attemptId}`)
    if (!expectedDirectory.startsWith(`${attemptsDirectory}${sep}`)) {
      throw acquisitionError('incompatible', 'The acquisition attempt escapes managed storage.')
    }
    const directoryStatus = await lstat(expectedDirectory)
    if (!directoryStatus.isDirectory() || directoryStatus.isSymbolicLink()) {
      throw acquisitionError('incompatible', 'The acquisition attempt is not a managed regular directory.')
    }
    const actualDirectory = await realpath(expectedDirectory)
    if (!actualDirectory.startsWith(`${attemptsDirectory}${sep}`)) {
      throw acquisitionError('incompatible', 'The acquisition attempt resolves outside managed storage.')
    }
    return actualDirectory
  }

  async removeResourceVersions(resourceId, keepDirectory = null) {
    await removeResourcePack(this.packStoreRoot, resourceId, keepDirectory)
    const versionsRoot = await this.managedDirectory('versions')
    const keep = keepDirectory ? resolve(keepDirectory) : null
    const expectedPrefix = `${safeSegment(resourceId)}-`
    const entries = await readdir(versionsRoot, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.name.startsWith(expectedPrefix)) continue
      const candidate = resolve(versionsRoot, entry.name)
      if (keep && candidate === keep) continue
      const status = await lstat(candidate)
      if (status.isSymbolicLink()) {
        await unlink(candidate)
        continue
      }
      if (!status.isDirectory()) {
        await unlink(candidate)
        continue
      }
      const actual = await realpath(candidate)
      if (!actual.startsWith(`${versionsRoot}${sep}`)) {
        throw acquisitionError('incompatible', 'A managed-looking resource version resolves outside application storage.')
      }
      // Windows briefly refuses to delete a file another reader has only just closed; a short
      // bounded retry turns that race into a finished removal.
      await rm(actual, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
    }
  }

  async removeOrphanAttempts(retainedNames) {
    const attemptsRoot = await this.managedDirectory('attempts')
    const entries = await readdir(attemptsRoot, { withFileTypes: true })
    const resourcePrefixes = this.catalog().filter((resource) => resource.delivery !== 'live' && resource.trustTier !== 'local').map((resource) => `${safeSegment(resource.id)}-`)
    for (const entry of entries) {
      if (retainedNames.has(entry.name) || !resourcePrefixes.some((prefix) => entry.name.startsWith(prefix))) continue
      const attemptId = entry.name.slice(resourcePrefixes.find((prefix) => entry.name.startsWith(prefix)).length)
      if (!isUuid(attemptId)) continue
      const candidate = join(attemptsRoot, entry.name)
      const status = await lstat(candidate)
      if (status.isSymbolicLink() || !status.isDirectory()) {
        await unlink(candidate)
        continue
      }
      const actual = await realpath(candidate)
      if (dirname(actual) !== attemptsRoot) throw acquisitionError('incompatible', 'An orphaned acquisition attempt escapes managed storage.')
      await rm(actual, { recursive: true, force: true })
    }
  }
}

// A user-accepted publisher snapshot (recorded by acceptStagedUpdate as state.pinOverride)
// replaces the catalog's pinned asset integrity contract, published version, scope line,
// and validator counts for every store operation on that resource. The catalog file itself
// is immutable release code; the accepted pin is durable per-resource state, and removing
// the resource clears it (defaultState carries no override), returning the resource to the
// reviewed catalog contract.
function resourceWithAcceptedPin(resource, state) {
  const pin = state?.pinOverride
  if (!pin || resource.delivery === 'live') return resource
  const assets = resource.assets.map((asset) => {
    const pinned = pin.assets[asset.id]
    return pinned ? { ...asset, bytes: pinned.bytes, sha256: pinned.sha256 } : asset
  })
  return {
    ...resource,
    publishedVersion: pin.sourceVersion,
    scope: pin.scope ?? resource.scope,
    validator: pin.validator ?? resource.validator,
    estimatedDownloadBytes: assets.every((asset) => asset.bytes !== null)
      ? assets.reduce((sum, asset) => sum + asset.bytes, 0)
      : resource.estimatedDownloadBytes,
    assets,
  }
}

// A resource as GET /api/resources presents it: its catalog copy without the validator's
// internals, each asset's source address, where it sits in the Library (its category and
// the work it belongs to, resolved from the ids the catalog entry names), and the editions
// the books it holds read as, so the Library counts and names them as Reading lists them.
function publicResource(resource, catalog = releaseResourceCatalog, catalogRegistry = null) {
  const { validator, assets, localDirectory: _localDirectory, corpusManifest: _corpusManifest, ...metadata } = resource
  const licenseInfo = publicLicenseInfo(resource, catalogRegistry)
  return {
    ...metadata,
    trustTier: resource.trustTier ?? 'official',
    worldId: resource.worldId ?? 'earth',
    ...(licenseInfo ? { license: licenseInfo } : {}),
    // The counts of a book's names pack are pinned in the catalog, so the Library shows them before download.
    ...(validator?.kind === 'chaptered-prose' ? { names: namesStatus(resource) } : {}),
    ...describeResourcePlacement(resource),
    editions: listEditionsByResource(catalog).get(resource.id) ?? [],
    delivery: resource.delivery ?? 'download',
    assets: assets.map(({ url, acquisition, ...asset }) => ({
      ...asset,
      sourceUrl: url,
      ...(acquisition?.kind === 'local-file' ? { acquisition: 'local-file' } : {}),
    })),
    validationSummary: validator,
  }
}

function defaultState(resourceId, resource = findResourceDefinition(resourceId)) {
  return withResourcePhase({
    resourceId,
    status: resource?.delivery === 'live' ? 'unchecked' : 'available',
    activeVersion: null,
    installedAt: null,
    attemptId: null,
    progress: null,
    validation: null,
    failure: null,
    updateComparison: null,
    updatedAt: null,
  })
}

// A removal that stopped part-way and whose record no longer matches the files on disk. The
// active files are kept untouched; Try again adds the resource anew.
function unfinishedRemovalState(resourceId, cause) {
  return {
    ...defaultState(resourceId),
    status: 'error',
    failure: {
      code: 'incompatible',
      message: 'An earlier removal did not finish, so this copy cannot be used.',
      details: { cause },
    },
    updatedAt: new Date().toISOString(),
  }
}

// A saved state file this release cannot read (damaged, or written by a different release) is
// set aside as evidence and replaced by this honest error. Try again adds the resource anew,
// reusing any files of the last activated copy that still match their pins.
function unreadableState(resourceId, cause, { setAside, resource = findResourceDefinition(resourceId) }) {
  // A live service keeps nothing on this device: it simply goes back to being checked again.
  if (resource?.delivery === 'live') {
    return { ...defaultState(resourceId, resource), updatedAt: new Date().toISOString() }
  }
  return {
    ...defaultState(resourceId, resource),
    status: 'error',
    failure: {
      code: 'unreadable-state',
      message: setAside
        ? 'Its saved download record could not be read and was set aside.'
        : 'Its saved download record could not be read.',
      details: { cause },
    },
    updatedAt: new Date().toISOString(),
  }
}

// Earlier releases recorded an unreadable state file as a generic incompatible failure with
// this exact message prefix. It is the same situation, so it gets the same honest error.
const LEGACY_UNREADABLE_STATE_PREFIX = 'The saved resource state could not be read. '

function isLegacyUnreadableState(state) {
  return state.status === 'error'
    && state.activeVersion === null
    && state.failure?.code === 'incompatible'
    && typeof state.failure.message === 'string'
    && state.failure.message.startsWith(LEGACY_UNREADABLE_STATE_PREFIX)
}

// A copy that was installed before but no longer passes its checks. The plain sentence says
// what is wrong with the reader's copy; the technical reason stays in the details.
function restoreFailure(resource, failure) {
  const code = failure.code === 'incompatible' ? 'incomplete' : failure.code
  const message = code === 'corrupt'
    ? `The copy of ${resource.title} on this device no longer matches the reviewed version.`
    : code === 'incomplete'
      ? `The copy of ${resource.title} on this device is incomplete.`
      : `The copy of ${resource.title} on this device could not be checked. ${failure.message}`
  return { code, message, details: { ...failure.details, reason: failure.message } }
}

function installedState(previous, resource, installedAt, validation) {
  return withResourcePhase({
    ...previous,
    resourceId: resource.id,
    status: 'installed',
    installedAt,
    activeVersion: resource.publishedVersion,
    attemptId: null,
    validation,
    progress: completeProgress(resource),
    failure: null,
    updateComparison: null,
    processingAction: undefined,
    updatedAt: installedAt,
  })
}

function processingState(previous, resource, installedAt, validation, action) {
  return withResourcePhase({
    ...previous,
    resourceId: resource.id,
    status: 'indexing',
    installedAt,
    activeVersion: resource.publishedVersion,
    attemptId: null,
    validation,
    progress: completeProgress(resource),
    failure: null,
    processingAction: action,
    updatedAt: new Date().toISOString(),
  })
}

function withResourcePhase(state) {
  return { ...state, phase: resourcePhase(state) }
}

function resourcePhase(state) {
  if (state.status === 'queued') return 'queued'
  if (state.status === 'downloading') return 'downloading'
  if (state.status === 'paused') return 'paused'
  if (state.status === 'verifying' || state.status === 'activating' || state.revalidating) return 'preparing'
  if (state.status === 'indexing') return 'indexing'
  if (state.status === 'installed' || state.status === 'online' || state.status === 'update-available' && state.activeVersion) return 'ready'
  if (state.status === 'removing') return 'removing'
  if (state.status === 'checking') return 'checking'
  if (state.status === 'error' || state.status === 'unavailable') return 'error'
  return 'idle'
}

const NAMES_VERSION_SUFFIX = /, names (\d{4}-\d{2}-\d{2})$/u

function splitNamesVersion(version) {
  if (typeof version !== 'string') return null
  const match = NAMES_VERSION_SUFFIX.exec(version)
  if (!match) return null
  return { base: version.slice(0, match.index), namesDate: match[1] }
}

function matchesRecoverableEdition(resource, effective, manifest) {
  if (!manifest || manifest.sourceUrl !== resource.sourceUrl) return false
  const contract = classifyInstalledAssetContract(effective, manifest.assets, manifest.sourceVersion)
  if (contract === null) return false
  if (manifest.sourceVersion === effective.publishedVersion && manifest.reviewedVersion === resource.reviewedVersion) {
    return true
  }
  if (contract.lineagePredecessorMatch || contract.realmsPredecessorMatch) {
    return true
  }
  if (contract.predecessorMatch && (resource.id === 'historical-map' || resource.id === 'world-history-atlas')) {
    return true
  }
  if (effective.validator?.kind === 'chaptered-prose' && effective.validator.names) {
    const currentPublished = splitNamesVersion(effective.publishedVersion)
    const currentReviewed = splitNamesVersion(resource.reviewedVersion)
    if (currentPublished && currentReviewed) {
      if (manifest.sourceVersion === currentPublished.base
        && (manifest.reviewedVersion === currentReviewed.base || manifest.reviewedVersion === resource.reviewedVersion)) {
        return true
      }
      const installedSource = splitNamesVersion(manifest.sourceVersion)
      const installedReviewed = splitNamesVersion(manifest.reviewedVersion)
      if (installedSource
        && installedReviewed
        && installedSource.base === currentPublished.base
        && installedReviewed.base === currentReviewed.base
        && installedSource.namesDate < currentPublished.namesDate
        && installedReviewed.namesDate <= currentPublished.namesDate) {
        return true
      }
    }
  }
  return false
}

function installedAssetMatchesCatalog(asset, manifest) {
  if (!manifest) return false
  const installedAsset = manifest.assets?.find((candidate) => candidate.id === asset.id && candidate.name === asset.name)
  if (!installedAsset) return false
  const integrity = manifest.validation?.integrity?.find((row) => row.assetId === asset.id)
  if (!integrity) return false
  return Number.isSafeInteger(asset.bytes)
    && asset.bytes > 0
    && /^[a-f0-9]{64}$/u.test(asset.sha256 ?? '')
    && integrity.bytes === asset.bytes
    && integrity.sha256 === asset.sha256
}

function assetIsShippedLocal(asset) {
  return asset.acquisition?.kind === 'local-file'
    || Boolean(asset.reviewedSource)
}

function isLocalCatalogUpdate(resource, manifest) {
  if (!manifest) return false
  const downloads = resource.assets.filter((candidate) => candidate.kind === 'download')
  if (downloads.length === 0) return false
  return downloads.every((asset) => installedAssetMatchesCatalog(asset, manifest) || assetIsShippedLocal(asset))
}

function localCatalogRemoteAssets(resource, manifest) {
  return resource.assets
    .filter((candidate) => candidate.kind === 'download')
    .map((asset) => {
      if (asset.acquisition?.kind === 'local-file') {
        return {
          assetId: asset.id,
          ok: true,
          localFile: true,
          bytes: asset.bytes,
          expectedBytes: asset.bytes,
        }
      }
      if (asset.reviewedSource) {
        return {
          assetId: asset.id,
          ok: true,
          reviewedCopy: true,
          bytes: asset.bytes,
          expectedBytes: asset.bytes,
        }
      }
      const integrity = manifest.validation?.integrity?.find((row) => row.assetId === asset.id)
      return {
        assetId: asset.id,
        ok: true,
        reusedInstalled: true,
        bytes: integrity?.bytes ?? asset.bytes,
        expectedBytes: asset.bytes,
      }
    })
}

function catalogUpdateComparison(effective, manifest) {
  const localReady = isLocalCatalogUpdate(effective, manifest)
  return {
    available: true,
    reviewedVersion: effective.reviewedVersion,
    publishedVersion: effective.publishedVersion,
    rights: effective.rights,
    scope: effective.scope,
    ...(localReady ? { remoteAssets: localCatalogRemoteAssets(effective, manifest) } : {}),
    changedAssets: [],
    canStage: false,
    checkedAt: new Date().toISOString(),
  }
}

function normalizeProgress(progress) {
  if (!progress) return null
  const assets = progress.assets.map((asset) => ({
    ...asset,
    completedBytes: nullableCount(asset.completedBytes) ? asset.completedBytes : null,
    totalBytes: nullableCount(asset.totalBytes) ? asset.totalBytes : null,
  }))
  const completedBytes = progress.completedBytes !== undefined
    ? progress.completedBytes
    : assets.reduce((sum, asset) => sum + (asset.completedBytes ?? 0), 0)
  const totalBytes = progress.totalBytes !== undefined
    ? progress.totalBytes
    : assets.every((asset) => asset.totalBytes !== null)
      ? assets.reduce((sum, asset) => sum + asset.totalBytes, 0)
      : null
  return { ...progress, assets, completedBytes, totalBytes }
}

function emptyProgress(resource) {
  return catalogProgress(resource, null)
}

function catalogProgress(resource, progress) {
  const normalized = normalizeProgress(progress)
  const previous = new Map((normalized?.assets ?? []).map((row) => [row.assetId, row]))
  const assets = resource.assets.map((asset) => previous.get(asset.id) ?? {
    assetId: asset.id,
    completedBytes: 0,
    totalBytes: nullableCount(asset.bytes) ? asset.bytes : null,
    complete: false,
  })
  const completedBytes = assets.reduce((sum, asset) => sum + (asset.completedBytes ?? 0), 0)
  const totalBytes = assets.every((asset) => asset.totalBytes !== null)
    ? assets.reduce((sum, asset) => sum + asset.totalBytes, 0)
    : null
  return { assets, completedBytes, totalBytes }
}

function completeProgress(resource) {
  const assets = resource.assets.map((asset) => {
    const bytes = nullableCount(asset.bytes) ? asset.bytes : null
    return { assetId: asset.id, completedBytes: bytes, totalBytes: bytes, complete: true }
  })
  const summed = assets.every((asset) => asset.totalBytes !== null)
    ? assets.reduce((sum, asset) => sum + asset.totalBytes, 0)
    : null
  const total = Number.isSafeInteger(resource.estimatedDownloadBytes) && resource.estimatedDownloadBytes >= 0
    ? resource.estimatedDownloadBytes
    : summed
  return {
    assets,
    completedBytes: total,
    totalBytes: total,
  }
}

// Windows fails a rename with EPERM/EACCES/EBUSY while another process holds the
// destination open for read (a concurrent store instance mid-readState) -- a transient
// race, not a permission problem. A short bounded retry converts that race into a
// successful atomic replace instead of persisting a spurious permission failure; a
// genuine denial still surfaces once the retries exhaust.
const RENAME_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
const RENAME_RETRY_ATTEMPTS = 4
const RENAME_RETRY_DELAY_MS = 40

/**
 * `renameImplementation` is injectable for tests only (forcing a real EPERM portably is
 * not possible); production callers always use the real fs rename.
 */
export async function renameWithRetry(fromPath, toPath, renameImplementation = rename) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await renameImplementation(fromPath, toPath)
      return
    } catch (error) {
      if (attempt >= RENAME_RETRY_ATTEMPTS || !RENAME_RETRY_CODES.has(error?.code)) throw error
      await new Promise((resolve) => setTimeout(resolve, RENAME_RETRY_DELAY_MS * attempt))
    }
  }
}

async function atomicWriteJson(filePath, value, { durable = false } = {}) {
  await mkdir(dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`
  try {
    if (durable) {
      const handle = await open(temporaryPath, fileConstants.O_WRONLY | fileConstants.O_CREAT | fileConstants.O_EXCL | (fileConstants.O_NOFOLLOW ?? 0), 0o600)
      try {
        await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, 'utf8')
        await handle.sync()
      } finally {
        await handle.close()
      }
    } else {
      await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
    }
    await renameWithRetry(temporaryPath, filePath)
    if (durable) await syncDirectory(dirname(filePath))
  } finally {
    await rm(temporaryPath, { force: true })
  }
}

async function syncDirectory(directory) {
  let handle
  try {
    handle = await open(directory, fileConstants.O_RDONLY)
    await handle.sync()
  } catch (error) {
    if (!['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM'].includes(error.code)) throw error
  } finally {
    await handle?.close()
  }
}

async function readBoundedJsonFile(filePath, maximumBytes) {
  const pathStatus = await lstat(filePath)
  if (!pathStatus.isFile() || pathStatus.isSymbolicLink()) throw new SyntaxError('The persisted JSON path is not a regular file.')
  const handle = await open(filePath, fileConstants.O_RDONLY | (fileConstants.O_NOFOLLOW ?? 0))
  try {
    const handleStatus = await handle.stat()
    if (!handleStatus.isFile() || handleStatus.nlink !== 1 || handleStatus.size > maximumBytes) {
      throw new SyntaxError('The persisted JSON file exceeds its bounded regular-file contract.')
    }
    const value = JSON.parse(await handle.readFile('utf8'))
    return value
  } finally {
    await handle.close()
  }
}

// A copy from Downloads that was cut off (the app closed mid-copy) leaves its partial file
// beside the finished one. It is never part of the installed copy, so it is dropped before
// the attempt becomes the installed version instead of sitting there for good.
async function removeInterruptedCopies(resource, directory) {
  const assetNames = new Set(resource.assets.map((asset) => asset.name))
  const entries = await readdir(directory, { withFileTypes: true })
  await Promise.all(entries
    .filter((entry) => {
      const match = /^(.+)\.[0-9a-f-]{36}\.part$/i.exec(entry.name)
      return entry.isFile() && match !== null && assetNames.has(match[1])
    })
    .map((entry) => rm(join(directory, entry.name), { force: true })))
}

async function removeManagedTemporaryFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  await Promise.all(entries
    .filter((entry) => entry.isFile() && /\.json\.\d+\.[0-9a-f-]{36}\.tmp$/i.test(entry.name))
    .map((entry) => rm(join(directory, entry.name), { force: true })))
}

async function availableStorageBytes(directory) {
  try {
    const storage = await statfs(directory, { bigint: true })
    return Number(storage.bavail * storage.bsize)
  } catch {
    return null
  }
}

async function fileSize(filePath) {
  try {
    return (await stat(filePath)).size
  } catch (error) {
    if (error.code === 'ENOENT') return 0
    throw error
  }
}

async function assertManagedAssetPath(rootDirectory, managedRootName, assetPath) {
  const actualRoot = await realpath(rootDirectory)
  const managedRoot = await realpath(join(rootDirectory, managedRootName))
  if (!managedRoot.startsWith(`${actualRoot}${sep}`)) {
    throw acquisitionError('incompatible', 'The managed storage root escapes the application-data directory.')
  }
  const parent = await realpath(dirname(assetPath))
  if (!parent.startsWith(`${managedRoot}${sep}`)) {
    throw acquisitionError('incompatible', 'The staged asset path escapes managed storage.')
  }
  try {
    const status = await lstat(assetPath)
    // Reject symlinks and hard-linked files: a same-user actor could otherwise hard-link an
    // external inode as the staged asset so the O_TRUNC/O_APPEND write mutates it.
    if (!status.isFile() || status.isSymbolicLink() || status.nlink !== 1) {
      throw acquisitionError('incompatible', 'The staged asset path is not a managed regular file.')
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

async function resolveReviewedNetworkTarget(value, lookupImplementation, signal) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || (url.port && url.port !== '443') || isIP(url.hostname)) {
    throw acquisitionError('incompatible', 'The reviewed source URL is not an approved HTTPS hostname.', { url: value })
  }
  let addresses
  try {
    const resolution = lookupImplementation(url.hostname, { all: true, verbatim: true })
    addresses = signal
      ? await Promise.race([
          resolution,
          new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason ?? new Error('DNS resolution aborted.')), { once: true })),
        ])
      : await resolution
  } catch (error) {
    throw acquisitionError('source-unreachable', 'The reviewed source hostname could not be resolved.', { host: url.hostname, cause: String(error) })
  }
  const results = Array.isArray(addresses) ? addresses : [addresses]
  if (results.length === 0 || results.some(({ address }) => !isPublicAddress(address))) {
    throw acquisitionError('incompatible', 'The reviewed source resolved to a non-public network address.', {
      host: url.hostname,
      addresses: results.map(({ address }) => address),
    })
  }
  return { address: results[0].address, family: results[0].family ?? isIP(results[0].address) }
}

function redirectHostApproved(hostname, allowedRedirectHosts) {
  if (!Array.isArray(allowedRedirectHosts)) return false
  return allowedRedirectHosts.some((allowedHost) => {
    if (typeof allowedHost !== 'string' || allowedHost.length === 0) return false
    if (!allowedHost.startsWith('*.')) return hostname === allowedHost
    const suffix = allowedHost.slice(2)
    return suffix.length > 0 && hostname.endsWith(`.${suffix}`)
  })
}

function isPublicAddress(address) {
  if (isIP(address) === 4) {
    const [first, second, third] = address.split('.').map(Number)
    if (first === 0 || first === 10 || first === 127 || first >= 224) return false
    if (first === 100 && second >= 64 && second <= 127) return false
    if (first === 169 && second === 254) return false
    if (first === 172 && second >= 16 && second <= 31) return false
    if (first === 192 && (second === 0 || second === 168 || second === 88 && third === 99)) return false
    if (first === 198 && (second === 18 || second === 19)) return false
    if (first === 198 && second === 51 && third === 100) return false
    if (first === 203 && second === 0 && third === 113) return false
    return true
  }
  if (isIP(address) === 6) {
    const normalized = canonicalIpv6(address)
    // Classify by the embedded IPv4 for every form that can carry one to a private or
    // loopback destination: IPv4-mapped (::ffff:), IPv4-compatible (::a.b.c.d, deprecated),
    // and the NAT64 well-known prefix (64:ff9b::/96). Otherwise a hostname resolving to,
    // e.g., ::ffff:7f00:1 or 64:ff9b::7f00:1 would slip through as "public".
    const embedded = embeddedIpv4Address(address)
    if (embedded) return isPublicAddress(embedded)
    if (normalized === '::' || normalized === '::1' || normalized.startsWith('fc') || normalized.startsWith('fd') || /^fe[89ab]/.test(normalized) || normalized.startsWith('ff')) return false
    if (normalized.startsWith('100:') || normalized.startsWith('2001:2:') || normalized.startsWith('2001:db8:')) return false
    return true
  }
  return false
}

function canonicalIpv6(address) {
  try {
    return new URL(`http://[${address}]/`).hostname.slice(1, -1).toLowerCase()
  } catch {
    return address.toLowerCase()
  }
}

function ipv6ToBytes(address) {
  const normalized = canonicalIpv6(address)
  if (isIP(normalized) !== 6) return null
  let core = normalized
  const dotted = core.match(/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/)
  if (dotted) {
    const quad = dotted[1].split('.').map(Number)
    if (quad.some((part) => part > 255)) return null
    core = `${core.slice(0, dotted.index)}${((quad[0] << 8) | quad[1]).toString(16)}:${((quad[2] << 8) | quad[3]).toString(16)}`
  }
  const compressed = core.includes('::')
  const [head, tail = ''] = compressed ? core.split('::') : [core, '']
  const headGroups = head ? head.split(':') : []
  const tailGroups = tail ? tail.split(':') : []
  const missing = 8 - headGroups.length - tailGroups.length
  if (compressed ? missing < 0 : missing !== 0) return null
  const groups = [...headGroups, ...Array(compressed ? missing : 0).fill('0'), ...tailGroups]
  if (groups.length !== 8) return null
  const bytes = []
  for (const group of groups) {
    const value = Number.parseInt(group || '0', 16)
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) return null
    bytes.push(value >> 8, value & 0xff)
  }
  return bytes
}

function embeddedIpv4Address(address) {
  const bytes = ipv6ToBytes(address)
  if (!bytes) return null
  const dottedQuad = () => `${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`
  const highZero = bytes.slice(0, 10).every((byte) => byte === 0)
  if (highZero && bytes[10] === 0xff && bytes[11] === 0xff) return dottedQuad()
  if (bytes.slice(0, 12).every((byte) => byte === 0)) {
    const quad = dottedQuad()
    return quad === '0.0.0.0' || quad === '0.0.0.1' ? null : quad
  }
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && bytes.slice(4, 12).every((byte) => byte === 0)) return dottedQuad()
  return null
}

async function pinnedHttpsFetch(value, options, target) {
  const url = new URL(value)
  const requestHeaders = new Headers(options.headers)
  if (!requestHeaders.has('user-agent')) requestHeaders.set('user-agent', 'Minnex.Study/0.8')
  return new Promise((resolveRequest, rejectRequest) => {
    const request = httpsRequest(url, {
      method: options.method ?? 'GET',
      headers: Object.fromEntries(requestHeaders),
      signal: options.signal,
      servername: url.hostname,
      lookup: (_hostname, lookupOptions, callback) => {
        if (lookupOptions?.all) callback(null, [target])
        else callback(null, target.address, target.family)
      },
    }, (incoming) => {
      const headers = new Headers()
      for (const [name, headerValue] of Object.entries(incoming.headers)) {
        for (const entry of Array.isArray(headerValue) ? headerValue : [headerValue]) {
          if (entry !== undefined) headers.append(name, entry)
        }
      }
      const body = options.method === 'HEAD' ? null : Readable.toWeb(incoming)
      const response = new Response(body, {
        status: incoming.statusCode ?? 500,
        statusText: incoming.statusMessage,
        headers,
      })
      Object.defineProperty(response, 'url', { value: url.href })
      resolveRequest(response)
    })
    request.once('error', rejectRequest)
    request.end()
  })
}

async function cancelResponseBody(response) {
  try {
    await response.body?.cancel()
  } catch {
    // The stream may already be consumed or closed.
  }
}

async function rejectResponse(response, error) {
  await cancelResponseBody(response)
  throw error
}

function isPublisherBrowserChallenge(response) {
  const action = response.headers.get('x-amzn-waf-action')
  if (action === 'challenge' || action === 'captcha') return true
  return response.status === 202 && numberHeader(response.headers.get('content-length')) === 0
}

function responseIsHtmlDocument(response) {
  const type = String(response.headers.get('content-type') ?? '').toLowerCase()
  return type.includes('text/html') || type.includes('application/xhtml+xml')
}

function isPublisherHumanCheck(response, asset) {
  // AWS WAF 202, empty 202, and HTML 200 for a pinned binary (Anubis and similar)
  // are the publisher asking a person to complete their own page. Do not treat
  // those bodies as the reviewed file. A pinned web page (a Gutenberg HTML book, a
  // Runeberg page) is HTML itself; its pinned hash still refuses any other page.
  if (isPublisherBrowserChallenge(response)) return true
  return response.status === 200 && responseIsHtmlDocument(response) && asset?.webPage !== true
}

function isCompletedFileResponse(response, { allowPartial = false, asset } = {}) {
  if (isPublisherHumanCheck(response, asset)) return false
  if (response.status === 200) return true
  return allowPartial && response.status === 206
}

function publisherHumanCheckError(asset, response) {
  const name = typeof asset === 'string' ? asset : asset.name
  const url = typeof asset === 'object' && asset ? asset.url : undefined
  const publisherPage = typeof asset === 'object' && asset ? (asset.publisherPage ?? asset.url) : undefined
  return acquisitionError(
    'publisher-human-check',
    `${name} needs you to complete the publisher's check on their own page, then choose the file they save.`,
    {
      status: response.status,
      contentType: response.headers.get('content-type'),
      wafAction: response.headers.get('x-amzn-waf-action'),
      fileName: name,
      url,
      publisherPage,
    },
  )
}

async function rejectUnlessCompletedFile(response, asset, { allowPartial = false } = {}) {
  const assetName = typeof asset === 'string' ? asset : asset.name
  if (isPublisherHumanCheck(response, typeof asset === 'object' ? asset : undefined)) {
    await rejectResponse(response, publisherHumanCheckError(asset, response))
  }
  if (!isCompletedFileResponse(response, { allowPartial, asset: typeof asset === 'object' ? asset : undefined })) {
    await rejectResponse(response, acquisitionError('source-unreachable', `${assetName} returned HTTP ${response.status}.`))
  }
}

function defaultDownloadsDirectory() {
  return join(homedir(), 'Downloads')
}

async function resolvePublisherFolder(folderPath) {
  const candidate = typeof folderPath === 'string' && folderPath.trim() !== '' ? folderPath.trim() : defaultDownloadsDirectory()
  if (candidate.length > 4_096 || candidate.includes('\0') || candidate.split(/[\\/]/u).includes('..')) {
    throw acquisitionError('incompatible', 'The folder path is not allowed.')
  }
  let resolved
  try {
    resolved = await realpath(candidate)
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw acquisitionError('incompatible', 'That folder does not exist. Save the publisher files, then copy them from Downloads.')
    }
    throw error
  }
  const status = await lstat(resolved)
  if (!status.isDirectory() || status.isSymbolicLink()) {
    throw acquisitionError('incompatible', 'The publisher files must be copied from a regular folder.')
  }
  return resolved
}

function pathIsInsideFolder(folder, filePath) {
  const prefix = folder.endsWith(sep) ? folder : `${folder}${sep}`
  return process.platform === 'win32'
    ? filePath.toLowerCase().startsWith(prefix.toLowerCase())
    : filePath.startsWith(prefix)
}

async function publisherFolderFileReady(folder, filePath) {
  const name = basename(filePath)
  if (!isReviewedAssetFileName(name)) return false
  let resolved
  try {
    resolved = await realpath(filePath)
  } catch {
    return false
  }
  if (!pathIsInsideFolder(folder, resolved) || basename(resolved) !== name) return false
  try {
    const status = await lstat(resolved)
    return status.isFile() && !status.isSymbolicLink()
  } catch {
    return false
  }
}

function remainingPublisherFiles(resource, progress) {
  const complete = new Set((progress?.assets ?? []).filter((row) => row.complete).map((row) => row.assetId))
  return resource.assets
    .filter((asset) => asset.kind === 'download' && !complete.has(asset.id))
    .map((asset) => ({
      assetId: asset.id,
      name: asset.name,
      url: asset.url,
      publisherPage: typeof asset.publisherPage === 'string' ? asset.publisherPage : null,
      bytes: asset.bytes ?? null,
      localFile: asset.acquisition?.kind === 'local-file',
    }))
}

function remainingNeedsPublisherPage(remaining) {
  return remaining.some((file) => typeof file.publisherPage === 'string' && file.publisherPage.length > 0)
}

function remainingNeedsLocalFile(remaining) {
  return remaining.some((file) => file.localFile === true)
}

function stateAfterPublisherCopy(current, remainingFiles, extraDetails = {}) {
  if (remainingNeedsLocalFile(remainingFiles)) {
    const blocked = remainingFiles.find((file) => file.localFile) ?? remainingFiles[0]
    return {
      ...current,
      status: 'error',
      failure: {
        code: 'local-file-required',
        message: `${blocked.name} is supplied as a reviewed local file. Put the exact file in Downloads, then choose Copy from Downloads.`,
        details: {
          ...(current.failure?.details ?? {}),
          fileName: blocked.name,
          url: blocked.url,
          remainingFiles,
          ...extraDetails,
        },
      },
      updatedAt: new Date().toISOString(),
    }
  }
  if (!remainingNeedsPublisherPage(remainingFiles)) {
    return {
      ...current,
      status: 'paused',
      failure: null,
      updatedAt: new Date().toISOString(),
    }
  }
  const blocked = remainingFiles.find((file) => file.publisherPage) ?? remainingFiles[0]
  return {
    ...current,
    status: 'error',
    failure: {
      code: 'publisher-human-check',
      message: `${blocked.name} needs you to complete the publisher's check on their own page, then copy the year zips from Downloads.`,
      details: {
        ...(current.failure?.details ?? {}),
        fileName: blocked.name,
        url: blocked.url,
        publisherPage: blocked.publisherPage,
        remainingFiles,
        ...extraDetails,
      },
    },
    updatedAt: new Date().toISOString(),
  }
}

function isReviewedAssetFileName(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 512
    && basename(value) === value
    && !value.includes('\0')
    && !value.includes('..')
}

const REVIEWED_SOURCE_PATH = /^reviewed-sources\/[A-Za-z0-9][A-Za-z0-9._/-]*$/

function isReviewedSourcePath(value) {
  return typeof value === 'string'
    && REVIEWED_SOURCE_PATH.test(value)
    && !value.includes('..')
    && !value.endsWith('/')
}

async function resolveReviewedSourcePath(rootDirectory, relativePath) {
  if (!isReviewedSourcePath(relativePath)) {
    throw acquisitionError('incompatible', 'The reviewed local source path is not allowed.')
  }
  const actualRoot = await realpath(rootDirectory)
  const candidate = resolve(actualRoot, ...relativePath.split('/'))
  const prefix = `${actualRoot}${sep}`
  if (!candidate.startsWith(prefix)) {
    throw acquisitionError('incompatible', 'The reviewed local source path escapes the application source tree.')
  }
  let resolved
  try {
    resolved = await realpath(candidate)
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  if (!resolved.startsWith(prefix)) {
    throw acquisitionError('incompatible', 'The reviewed local source path escapes the application source tree.')
  }
  const status = await lstat(resolved)
  if (!status.isFile() || status.isSymbolicLink()) {
    throw acquisitionError('incompatible', 'The reviewed local source is not a regular file.')
  }
  return resolved
}

async function readBoundedResponseBytes(response, maximumBytes, label) {
  const declaredBytes = numberHeader(response.headers.get('content-length'))
  if (declaredBytes !== null && declaredBytes > maximumBytes) {
    await rejectResponse(response, acquisitionError('incompatible', `${label} exceeds its reviewed size limit.`, {
      declaredBytes,
      maximumBytes,
    }))
  }
  if (!response.body) throw acquisitionError('source-unreachable', `${label} returned no response body.`)

  const chunks = []
  let observedBytes = 0
  try {
    for await (const chunk of Readable.fromWeb(response.body)) {
      observedBytes += chunk.length
      if (observedBytes > maximumBytes) {
        await cancelResponseBody(response)
        throw acquisitionError('incompatible', `${label} exceeded its reviewed size limit while downloading.`, {
          observedBytes,
          maximumBytes,
        })
      }
      chunks.push(chunk)
    }
  } catch (error) {
    if (error?.resourceFailure) throw error
    throw acquisitionError('source-unreachable', `${label} could not finish downloading.`, { cause: String(error) })
  }
  return Buffer.concat(chunks, observedBytes)
}

async function readBoundedJsonResponse(response, maximumBytes) {
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!/^application\/(?:[a-z0-9.+-]+\+)?json(?:;|$)/.test(contentType)) {
    await rejectResponse(response, acquisitionError('incompatible', 'OpenHistoricalMap TileJSON returned an unexpected media type.', { contentType }))
  }
  const declaredBytes = numberHeader(response.headers.get('content-length'))
  if (declaredBytes !== null && declaredBytes > maximumBytes) {
    await rejectResponse(response, acquisitionError('incompatible', 'OpenHistoricalMap TileJSON exceeds its reviewed size limit.', { declaredBytes, maximumBytes }))
  }
  if (!response.body) throw acquisitionError('source-unreachable', 'OpenHistoricalMap TileJSON returned no response body.')
  const chunks = []
  let observedBytes = 0
  for await (const chunk of Readable.fromWeb(response.body)) {
    observedBytes += chunk.length
    if (observedBytes > maximumBytes) {
      await cancelResponseBody(response)
      throw acquisitionError('incompatible', 'OpenHistoricalMap TileJSON exceeded its reviewed size limit while streaming.', { observedBytes, maximumBytes })
    }
    chunks.push(chunk)
  }
  const metadata = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw acquisitionError('incompatible', 'OpenHistoricalMap returned a non-object TileJSON document.')
  }
  return metadata
}

function isUuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function isResourceState(value, resourceId, resource = findResourceDefinition(resourceId)) {
  if (!isRecord(value) || value.resourceId !== resourceId || !resourceStatuses.has(value.status)) return false
  const allowedKeys = new Set(['resourceId', 'status', 'phase', 'activeVersion', 'installedAt', 'attemptId', 'progress', 'validation', 'failure', 'updateComparison', 'updatedAt', 'startedAt', 'removingDirectory', 'previousInstalledAt', 'revalidating', 'pinOverride', 'processingAction'])
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return false
  if (value.phase !== undefined && (!resourcePhases.has(value.phase) || value.phase !== resourcePhase(value))) return false
  if (value.processingAction !== undefined && !['install', 'remove'].includes(value.processingAction)) return false
  if (value.revalidating !== undefined && typeof value.revalidating !== 'boolean') return false
  if (value.pinOverride !== undefined && value.pinOverride !== null && !validPinOverride(value.pinOverride)) return false
  if (!nullableBoundedString(value.activeVersion, 512) || !nullableDate(value.installedAt) || !nullableDate(value.updatedAt) || !nullableDate(value.startedAt) || !nullableDate(value.previousInstalledAt)) return false
  if (value.attemptId !== null && !isUuid(value.attemptId)) return false
  if (value.validation !== null && !isRecord(value.validation)) return false
  if (!validFailure(value.failure) || !validProgress(value.progress, resource) || !validUpdateComparison(value.updateComparison)) return false
  if (resource?.delivery === 'live' && !['unchecked', 'checking', 'online', 'unavailable'].includes(value.status)) return false
  if (resource?.delivery !== 'live' && ['unchecked', 'checking', 'online', 'unavailable'].includes(value.status)) return false
  if (value.status === 'installed' && (value.activeVersion === null || value.installedAt === null || value.validation === null)) return false
  if (value.status === 'indexing' && value.processingAction === undefined) return false
  if (value.processingAction !== undefined && !['indexing', 'error'].includes(value.status)) return false
  if (value.processingAction === 'install' && (value.activeVersion === null || value.installedAt === null || value.validation === null)) return false
  if (value.processingAction === 'remove' && value.activeVersion !== null) return false
  if (value.status === 'removing' && (value.activeVersion === null || typeof value.removingDirectory !== 'string' || basename(value.removingDirectory) !== value.removingDirectory)) return false
  if (value.removingDirectory !== undefined && value.status !== 'removing') return false
  return true
}

// The most files one resource may persist. A chaptered work is one file per chapter (The Three
// Musketeers has 71; a long cycle has several hundred), so the bound is sized for books while
// still rejecting a persisted record that lists an absurd number of files.
// A Wikisource or Runeberg edition pins one file per printed page, so a long book has hundreds.
const MAXIMUM_RESOURCE_ASSETS = 2048

function isActiveManifest(value, resourceId) {
  if (!isRecord(value) || value.format !== 'memex-study-data-pack' || value.version !== 1 || value.resourceId !== resourceId) return false
  if (![value.sourceUrl, value.sourceVersion, value.reviewedVersion, value.rights, value.attribution, value.scope].every((field) => typeof field === 'string' && field.length > 0 && field.length <= 8_192)) return false
  if (!nullableDate(value.installedAt) || typeof value.installedAt !== 'string') return false
  if (typeof value.directory !== 'string') return false
  const inPackStore = value.directory.startsWith(`${PACK_DIRECTORY_PREFIX}${resourceId}/`)
  if (!inPackStore && (basename(value.directory) !== value.directory || !value.directory.startsWith(`${safeSegment(resourceId)}-`))) return false
  if (!Array.isArray(value.assets) || value.assets.length === 0 || value.assets.length > MAXIMUM_RESOURCE_ASSETS || value.assets.some((asset) => !isRecord(asset) || asset.kind !== 'download' || typeof asset.id !== 'string' || typeof asset.name !== 'string' || asset.id.length > 256 || asset.name.length > 512 || !isSafePackRelativePath(asset.name))) return false
  if (!isRecord(value.validation) || !Array.isArray(value.validation.integrity) || value.validation.integrity.length !== value.assets.length || !isRecord(value.validation.scope)) return false
  if (value.validation.integrity.some((row) => !isRecord(row) || typeof row.assetId !== 'string' || !Number.isSafeInteger(row.bytes) || row.bytes <= 0 || !/^[a-f0-9]{64}$/.test(row.sha256 ?? ''))) return false
  return true
}

function isRecord(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function nullableBoundedString(value, maximumLength) {
  return value === null || typeof value === 'string' && value.length > 0 && value.length <= maximumLength
}

function nullableDate(value) {
  return value === undefined || value === null || typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value))
}

function validFailure(value) {
  return value === null || isRecord(value) && typeof value.code === 'string' && value.code.length <= 128 && typeof value.message === 'string' && value.message.length <= 8_192 && (value.details === undefined || isRecord(value.details))
}

function validProgress(value, resource) {
  if (value === null) return true
  if (!isRecord(value) || !Array.isArray(value.assets) || value.assets.length > (resource?.assets.length ?? MAXIMUM_RESOURCE_ASSETS)) return false
  if ((value.completedBytes !== undefined && !nullableCount(value.completedBytes))
    || (value.totalBytes !== undefined && !nullableCount(value.totalBytes))) return false
  return value.assets.every((asset) => isRecord(asset) && typeof asset.assetId === 'string' && asset.assetId.length <= 256 && typeof asset.complete === 'boolean' && nullableCount(asset.completedBytes) && nullableCount(asset.totalBytes))
}

function nullableCount(value) {
  return value === null || Number.isSafeInteger(value) && value >= 0
}

function validUpdateComparison(value) {
  if (value === null) return true
  if (!isRecord(value) || ![null, true, false].includes(value.available)) return false
  if (![value.reviewedVersion, value.publishedVersion, value.rights, value.scope].every((field) => typeof field === 'string' && field.length <= 8_192)) return false
  if (value.remoteAssets !== undefined && !(Array.isArray(value.remoteAssets) && value.remoteAssets.length <= MAXIMUM_RESOURCE_ASSETS && value.remoteAssets.every((asset) => isRecord(asset) && typeof asset.assetId === 'string' && typeof asset.ok === 'boolean'))) return false
  if (value.changedAssets !== undefined && !(Array.isArray(value.changedAssets) && value.changedAssets.length <= MAXIMUM_RESOURCE_ASSETS && value.changedAssets.every((asset) => isRecord(asset) && typeof asset.assetId === 'string'))) return false
  if (value.canStage !== undefined && typeof value.canStage !== 'boolean') return false
  if (value.staging !== undefined && typeof value.staging !== 'boolean') return false
  if (!nullableDate(value.checkedAt)) return false
  if (value.staged !== undefined && !validStagedSnapshot(value.staged)) return false
  return true
}

function validStagedSnapshot(value) {
  if (!isRecord(value)) return false
  if (!nullableDate(value.stagedAt) || !isUuid(value.attemptId)) return false
  if (!(typeof value.sourceVersion === 'string' && value.sourceVersion.length > 0 && value.sourceVersion.length <= 512)) return false
  if (!(typeof value.scope === 'string' && value.scope.length <= 8_192)) return false
  if (!isRecord(value.validator)) return false
  if (!Array.isArray(value.assets) || value.assets.length === 0 || value.assets.length > MAXIMUM_RESOURCE_ASSETS) return false
  return value.assets.every((asset) => isRecord(asset)
    && typeof asset.assetId === 'string' && asset.assetId.length <= 256
    && Number.isSafeInteger(asset.bytes) && asset.bytes > 0
    && /^[a-f0-9]{64}$/.test(asset.sha256 ?? ''))
}

// An accepted publisher pin: the effective per-resource contract replacing the catalog's
// asset integrity, published version, scope line, and validator counts.
function validPinOverride(value) {
  if (!isRecord(value)) return false
  if (!(typeof value.sourceVersion === 'string' && value.sourceVersion.length > 0 && value.sourceVersion.length <= 512)) return false
  if (!nullableDate(value.acceptedAt)) return false
  if (value.scope !== undefined && !(typeof value.scope === 'string' && value.scope.length <= 8_192)) return false
  if (value.validator !== undefined && !isRecord(value.validator)) return false
  if (!isRecord(value.assets)) return false
  const entries = Object.entries(value.assets)
  if (entries.length === 0 || entries.length > MAXIMUM_RESOURCE_ASSETS) return false
  return entries.every(([assetId, pinned]) => assetId.length <= 256 && isRecord(pinned)
    && Number.isSafeInteger(pinned.bytes) && pinned.bytes > 0
    && /^[a-f0-9]{64}$/.test(pinned.sha256 ?? ''))
}

// Version label for a staged publisher snapshot: the publisher's own Last-Modified date
// when it sent one, otherwise today. Suffixed when it would collide with the version the
// pin is replacing, so the two snapshots stay distinguishable everywhere versions show.
async function stagedUsfmProposal(resource, attemptDirectory, attemptId, lastModified, stagedAssets) {
  const usfmAsset = resource.assets.find((candidate) => candidate.id === 'usfm')
  if (!usfmAsset) throw acquisitionError('incompatible', 'This resource has no USFM archive to audit.')
  const structure = await auditUsfmStructure(join(attemptDirectory, usfmAsset.name))
  const formatCount = (value) => value.toLocaleString('en-US')
  return {
    stagedAt: new Date().toISOString(),
    attemptId,
    sourceVersion: proposedSourceVersion(lastModified, resource),
    scope: `${structure.books.length} books, ${formatCount(structure.chapters)} chapters, ${formatCount(structure.verses)} verse markers`,
    validator: {
      kind: 'usfm-structural',
      expectedBooks: structure.books,
      expectedChapters: structure.chapters,
      expectedVerses: structure.verses,
      expectedDistinctAddresses: structure.distinctAddresses,
      expectedNonEmptyVerses: structure.nonEmptyVerses,
    },
    assets: stagedAssets,
  }
}

async function observeDownloadedAssets(resource, assetPaths) {
  const observed = new Map()
  for (const asset of resource.assets.filter((candidate) => candidate.kind === 'download')) {
    const filePath = assetPaths.get(asset.id)
    if (!filePath) throw acquisitionError('incomplete', `Missing ${asset.name}.`)
    const bytes = await fileSize(filePath)
    if (bytes <= 0) throw acquisitionError('incomplete', `${asset.name} is empty.`)
    observed.set(asset.id, { bytes, sha256: await hashFile(filePath) })
  }
  return observed
}

function downloadedAssetsMatchContract(resource, observed) {
  return resource.assets.filter((asset) => asset.kind === 'download').every((asset) => {
    const downloaded = observed.get(asset.id)
    return downloaded
      && downloaded.bytes === asset.bytes
      && downloaded.sha256 === asset.sha256
  })
}

async function adoptDriftedStructure(resource, assetPaths, pin) {
  const kind = resource.validator?.kind
  if (kind === 'usfm' || kind === 'usfm-structural') {
    const archivePath = assetPaths.get('usfm')
    if (!archivePath) return null
    const structure = await auditUsfmStructure(archivePath)
    if (!sameStringList(structure.books, resource.validator.expectedBooks)) return null
    const formatCount = (value) => value.toLocaleString('en-US')
    return {
      ...pin,
      scope: `${structure.books.length} books, ${formatCount(structure.chapters)} chapters, ${formatCount(structure.verses)} verse markers`,
      validator: {
        kind: 'usfm-structural',
        expectedBooks: structure.books,
        expectedChapters: structure.chapters,
        expectedVerses: structure.verses,
        expectedDistinctAddresses: structure.distinctAddresses,
        expectedNonEmptyVerses: structure.nonEmptyVerses,
      },
    }
  }
  if (kind === 'wikidata-landmark-pack') {
    let landmarks = 0
    let dated = 0
    try {
      for (const chunk of WORLD_LANDMARK_CHUNKS) {
        const path = assetPaths.get(chunk.id)
        if (!path) return null
        const snapshot = JSON.parse(await readFile(path, 'utf8'))
        const validated = validateLandmarkSnapshot(snapshot, chunk.qids)
        landmarks += validated.landmarks.length
        dated += validated.datedCount
      }
    } catch {
      return null
    }
    if (landmarks !== resource.validator.expectedLandmarks) return null
    return {
      ...pin,
      scope: `${landmarks} landmark places; ${dated} carry dates from their source records`,
      validator: {
        ...resource.validator,
        expectedLandmarks: landmarks,
        expectedDatedLandmarks: dated,
      },
    }
  }
  return null
}

function sameStringList(actual, expected) {
  return Array.isArray(actual)
    && Array.isArray(expected)
    && actual.length === expected.length
    && actual.every((value, index) => value === expected[index])
}

// The publisher URL first, then the asset's reviewed mirrors in catalog order. A mirror is only
// offered for an asset that pins exact bytes, so every source is held to the same size and hash.
function reviewedSourceUrls(asset) {
  const mirrors = assetPinsExactBytes(asset) && Array.isArray(asset.mirrorUrls) ? asset.mirrorUrls : []
  return [asset.url, ...mirrors]
}

function publisherSnapshotBoundBytes(asset) {
  return Math.min(Math.max((asset.bytes ?? 0) * 4, 16_000_000), 256_000_000)
}

function assetPinsExactBytes(asset) {
  return typeof asset.immutableRevision === 'string' && asset.immutableRevision.length > 0
}

function validateMutableContentRange(value, expectedStart, maximumTotal) {
  const match = value?.match(/^bytes (\d+)-(\d+)\/(\d+)$/)
  const start = Number(match?.[1])
  const end = Number(match?.[2])
  const total = Number(match?.[3])
  if (!match || start !== expectedStart || end < start || total > maximumTotal || end >= total) {
    throw acquisitionError('incompatible', 'The publisher returned an invalid resume range.', {
      expectedStart,
      maximumTotal,
      contentRange: value,
    })
  }
}

function proposedSourceVersion(lastModified, resource) {
  const parsed = lastModified ? new Date(lastModified) : new Date()
  const label = Number.isFinite(parsed.valueOf())
    ? parsed.toISOString().slice(0, 10)
    : new Date().toISOString().slice(0, 10)
  return label === resource.publishedVersion ? `${label} (revised)` : label
}

function normalizeFailure(error) {
  if (error instanceof ResourceValidationError) return { code: error.code, message: error.message, details: error.details }
  if (error?.resourceFailure) return error.resourceFailure
  if (error?.code === 'EACCES' || error?.code === 'EPERM') return { code: 'permission-denied', message: 'Minnex Study cannot write to its application-data directory.', details: { cause: String(error) } }
  if (error?.code === 'ENOSPC') return { code: 'insufficient-storage', message: 'The device ran out of storage during acquisition.', details: { cause: String(error) } }
  return { code: 'incompatible', message: error instanceof Error ? error.message : String(error), details: {} }
}

function acquisitionError(code, message, details = {}) {
  const error = new Error(message)
  error.resourceFailure = { code, message, details }
  return error
}

function requireResource(resourceId) {
  const resource = findResourceDefinition(resourceId)
  if (!resource) throw acquisitionError('not-found', `Unknown resource ${resourceId}.`)
  return resource
}

function safeSegment(value) {
  return String(value).toLowerCase().replaceAll(/[^a-z0-9.-]+/g, '-').replaceAll(/^-|-$/g, '')
}

function numberHeader(value) {
  if (!value) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function validateContentRange(value, expectedStart, expectedTotal) {
  const match = value?.match(/^bytes (\d+)-(\d+)\/(\d+)$/)
  const start = Number(match?.[1])
  const end = Number(match?.[2])
  const total = Number(match?.[3])
  if (!match || start !== expectedStart || end < start || total !== expectedTotal || end >= total) {
    throw acquisitionError('incompatible', 'The publisher returned an invalid resume range.', {
      expectedStart,
      expectedTotal,
      observed: value ?? null,
    })
  }
}

function assertExactHttpsResponse(requestedUrl, response, expectedHost) {
  const requested = new URL(requestedUrl)
  if (requested.protocol !== 'https:' || requested.host !== expectedHost) {
    throw acquisitionError('incompatible', 'The live service request escaped the reviewed HTTPS host.', { url: requestedUrl })
  }
  if (response.status >= 300 && response.status < 400) {
    throw acquisitionError('incompatible', 'The live service attempted an unreviewed redirect.', {
      location: response.headers.get('location'),
      url: requestedUrl,
    })
  }
  if (response.url) {
    const finalUrl = new URL(response.url)
    if (finalUrl.href !== requested.href) {
      throw acquisitionError('incompatible', 'The live service response escaped the reviewed HTTPS host.', { url: response.url })
    }
  }
}

async function readLockOwner(lockPath) {
  try {
    return JSON.parse(await readFile(lockPath, 'utf8'))
  } catch {
    return null
  }
}

function processIsRunning(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

export const resourceStatusValues = [...resourceStatuses]
export const resourcePhaseValues = [...resourcePhases]
