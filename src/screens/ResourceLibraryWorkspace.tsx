import { ArrowPathIcon, ArrowUpTrayIcon, BookOpenIcon, CheckCircleIcon, ChevronDownIcon, CloudArrowDownIcon, DocumentPlusIcon, FolderIcon, GlobeAltIcon, MapIcon, PauseIcon, PlayIcon, ServerStackIcon, ShieldCheckIcon, SparklesIcon, StopIcon, TrashIcon, UsersIcon, XMarkIcon } from '@heroicons/react/16/solid'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type DragEvent, type FormEvent, type HTMLAttributes, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { ApplicationShell, InspectorSection, shellLayoutFlags, showToast, useShellLayoutMode } from '../components/layout'
import { SourcePreviewLink } from '../components/knowledge/SourcePreviewLink'
import { useShell } from '../components/layout/shell-context'
import { mergeClassNames } from '../components/merge-class-names'
import { DetailGroup, DetailRows } from '../components/objects/ObjectCard'
import { Badge, Button, Disclosure, SearchField, SegmentedControl } from '../components/primitives'
import { useCorpora } from '../resources/corpus-api'
import {
  acceptResourceLicense,
  addCatalogSource,
  cancelLocalPackExtraction,
  getLocalPackExtractionStatus,
  importLocalPack,
  listCatalogSources,
  listLocalLlmBackends,
  previewLocalPack,
  refreshCatalogSource,
  removeCatalogSource,
  removeLocalPack,
  startLocalPackExtraction,
  useResourceLibrary,
  type CatalogSourceSummary,
  type LocalExtractionJob,
  type LocalImportMetadata,
  type LocalLlmBackendInfo,
  type LocalPackImportResult,
  type LocalPackPreview,
  type ResourceEntry,
  type ResourceState,
  type ResourceStatus,
} from '../resources/resource-api'
import type { AppRoute } from './app-routes'
import {
  ALL_SUBJECTS,
  ANY_TIME,
  ANYWHERE,
  NOVELS_SHELF_ID,
  LIVE_UNREACHABLE_NOTE,
  UPDATES_FILTER,
  buildLibraryGroups,
  buildVersionDetailRows,
  collapseTierGroupItems,
  companionBookId,
  companionResourcesToAcquire,
  companionWorkStatus,
  countOnDevice,
  deviceCountLine,
  downloadPercentage,
  addLabel,
  formatBytes,
  formatDownloadAndDiskSize,
  formatFailureMessage,
  groupMapShelfItems,
  hasLargerDiskSize,
  isCompanionEvidence,
  isLocalPack,
  isOnDevice,
  isPublisherPack,
  isWorkFoldable,
  joinTitles,
  inLibraryTab,
  installedTierSibling,
  languagePreview,
  libraryAtlasLayer,
  libraryBadge,
  libraryMapPurpose,
  libraryMetaLine,
  libraryReadTarget,
  librarySubjectOptions,
  libraryUse,
  liveServiceUnreachable,
  manualRecoveryHref,
  matchesLibraryFilter,
  matchesNovelFilters,
  needsLicenseAcceptance,
  novelFilterOptions,
  novelShelfLine,
  matchesLibraryText,
  remainingStarterEntries,
  removalConsequenceIn,
  resourceContentsLine,
  resourceEditionList,
  resourceNamesBadge,
  sanitizeLibraryError,
  starterSetSizeSummary,
  tierGroupSiblings,
  workContentsLine,
  workUpdateCount,
  type CollapsedLibraryItem,
  type LibraryBadge,
  type LibraryBucket,
  type LibraryEditionItem,
  type LibraryFilter,
  type LibraryTierGroupItem,
  type NovelFilterOption,
  type LibraryTab,
  type LibraryWorkItem,
} from './library-shelf'
import { Toggle } from '../components/primitives/Toggle'
import {
  fetchPreferences,
  orderStarterQueue,
  readCachedStudyPreferences,
  savePreferences,
  subscribeStudyPreferences,
  type StudyPreferences,
} from '../resources/settings-api'
import { notifyInstalledWorldsChanged } from '../resources/worlds-api'

const ACTIVE_STATUSES = new Set(['queued', 'downloading', 'verifying', 'activating', 'indexing', 'paused'])
import type { WorkspaceProperties } from './workspace-contract'

// The Library (#/library, and #/library?tab=get): the books and maps on this device, each
// opening with one action (Read, Open, Show on atlas), and everything else to get, each with
// one Add. The shelf is sorted by subject (Religions and scriptures, Classical, Maps, … as the
// catalog names them); a work gathers its editions and its people and places under one title.
// A row opens its panel on click: what it is, where it comes from, its rights, its size, the
// one action, Technical details folded away, and Remove… that says in words what stops working.

const OFFLINE_ADD_REASON = 'Downloading needs a connection'
const OFFLINE_UPDATE_REASON = 'Updating needs a connection'
const OFFLINE_MAP_REASON = 'Online maps need a connection'
const OFFLINE_ONLY_REASON = 'Offline-only mode is on'
// Statuses in which the resource is busy finishing something and has nothing to press.
const SETTLING: readonly ResourceStatus[] = ['checking', 'verifying', 'activating', 'indexing', 'removing']

const TAB_OPTIONS = [
  { label: 'On this device', value: 'device' },
  { label: 'Get more', value: 'get' },
] as const

export function ResourceLibraryWorkspace({ route, onNavigate }: WorkspaceProperties) {
  const shell = useShell()
  const phoneChrome = shellLayoutFlags(useShellLayoutMode()).usesPhoneChrome
  const library = useResourceLibrary()
  const { corpora, reload: reloadCorpora } = useCorpora()
  const online = shell.online && library.online
  const tab: LibraryTab = route.libraryTab === 'get' ? 'get' : 'device'
  const [filter, setFilter] = useState<LibraryFilter>(ALL_SUBJECTS)
  const [novelRegion, setNovelRegion] = useState(ANYWHERE)
  const [novelEra, setNovelEra] = useState(ANY_TIME)
  const [text, setText] = useState('')
  const [inspectedId, setInspectedId] = useState<string | null>(null)
  const [importModalOpen, setImportModalOpen] = useState(false)
  const [extractingEntryId, setExtractingEntryId] = useState<string | null>(null)
  const [sourcesModalOpen, setSourcesModalOpen] = useState(false)
  const [catalogSources, setCatalogSources] = useState<readonly CatalogSourceSummary[]>([])
  const [pendingLicenseEntry, setPendingLicenseEntry] = useState<ResourceEntry | null>(null)
  const [acceptingLicense, setAcceptingLicense] = useState(false)
  // Long works the reader unfolded (see LONG_WORK_EDITIONS).
  const [unfoldedWorks, setUnfoldedWorks] = useState<ReadonlySet<string>>(() => new Set())
  // Selected quality/size variant per collapsed multi-tier row (e.g. terrain-relief, ohm-offline).
  const [selectedTierByGroup, setSelectedTierByGroup] = useState<Record<string, string>>({})
  const [confirmingRemoval, setConfirmingRemoval] = useState<string | null>(null)
  // Resources being removed right now: their rows stay where they are and say so until the
  // removal finishes.
  const [removingIds, setRemovingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const checkingUpdatesRef = useRef(false)
  const [updatingAll, setUpdatingAll] = useState(false)
  const updatingAllRef = useRef(false)
  const [studyPrefs, setStudyPrefs] = useState<StudyPreferences>(() => readCachedStudyPreferences())
  const [prefsLoading, setPrefsLoading] = useState(true)
  const offlineOnly = studyPrefs.offlineOnly
  const [announcement, setAnnouncementState] = useState({ id: 0, text: '' })
  const [assertiveAnnouncement, setAssertiveAnnouncementState] = useState({ id: 0, text: '' })
  const previousStatuses = useRef<Map<string, ResourceStatus> | null>(null)
  const liveCheckStarted = useRef(false)
  const autoCopyStarted = useRef(new Set<string>())
  const setAnnouncement = (message: string) => setAnnouncementState((current) => ({ id: current.id + 1, text: message }))
  const setAssertiveAnnouncement = (message: string) => setAssertiveAnnouncementState((current) => ({ id: current.id + 1, text: message }))

  // --- what each row does ----------------------------------------------------------------

  const worldHistoryMapEntry = useMemo(
    () => library.entries.find((entry) => entry.resource.id === 'world-history-atlas') ?? null,
    [library.entries],
  )
  const worldHistoryMapInstalled = worldHistoryMapEntry !== null && isOnDevice(worldHistoryMapEntry)
  const worldHistoryMapSize = formatBytes(worldHistoryMapEntry?.resource.estimatedDownloadBytes ?? null)

  // Read opens the book in Reading at its remembered place, with this edition as the first
  // column; Open shows the people and places of that book; Open lineage opens Rulers and
  // families directly in Lineage; Show on atlas opens the map as the reader left it with this
  // map's layer turned on. Each records the Library as the way back.
  const openResource = (entry: ResourceEntry) => {
    const use = libraryUse(entry.resource)
    if (use.kind === 'lineage') {
      shell.openRoute({ view: 'lineage' })
      return
    }
    if (use.kind === 'atlas') {
      const layer = libraryAtlasLayer(entry.resource)
      if (entry.resource.id === 'open-historical-map' && !worldHistoryMapInstalled && worldHistoryMapEntry && online && !offlineOnly) {
        const baseStatus = worldHistoryMapEntry.state.status
        if (baseStatus === 'available' || baseStatus === 'paused' || baseStatus === 'error') {
          const action = baseStatus === 'available' ? 'acquire' : 'retry'
          void library.runAction('world-history-atlas', action).catch(() => undefined)
          for (const companion of companionResourcesToAcquire(worldHistoryMapEntry, library.entries)) {
            void library.runAction(companion.resource.id, 'acquire').catch(() => undefined)
          }
        }
      }
      shell.openRoute(layer ? { view: 'atlas', layer } : { view: 'atlas' })
      return
    }
    if (use.kind === 'open') {
      const book = companionBookId(entry, library.entries)
      shell.openRoute(book ? { view: 'people', book } : { view: 'people' })
      return
    }
    const target = libraryReadTarget(entry.resource, corpora)
    if (target) shell.openRoute({ view: 'reading', corpusId: target.corpusId, workId: target.workId, edition: target.editionId })
    else shell.navigate('reading')
  }
  // Read on one edition of a resource that holds several (the Odyssey's translations, the
  // Poetic and the Prose Edda).
  const readEdition = (item: LibraryEditionItem) => shell.openRoute({ view: 'reading', corpusId: item.corpusId, workId: item.workId, edition: item.editionId })
  const openResourceReference = useRef(openResource)
  openResourceReference.current = openResource

  // Announce how adding, pausing, failing, and updating turn out. A book or map that has just
  // become ready says so in a toast whose one action uses it.
  useEffect(() => {
    const current = new Map(library.entries.map((entry) => [entry.resource.id, entry.state.status]))
    if (previousStatuses.current) {
      const messages: string[] = []
      for (const entry of library.entries) {
        const previous = previousStatuses.current.get(entry.resource.id)
        if (!previous || previous === entry.state.status) continue
        if (entry.state.status === 'installed' && ['queued', 'downloading', 'verifying', 'activating', 'indexing'].includes(previous)) {
          notifyInstalledWorldsChanged()
          const use = libraryUse(entry.resource)
          showToast({ message: `${entry.resource.title} is ready`, action: { label: use.label, onAct: () => openResourceReference.current(entry) } })
          continue
        }
        const message = transitionAnnouncement(entry, previous)
        if (message && ['error', 'unavailable'].includes(entry.state.status)) setAssertiveAnnouncement(message)
        else if (message) messages.push(message)
      }
      if (messages.length > 0) setAnnouncement(messages.join(' '))
    }
    previousStatuses.current = current
  }, [library.entries])

  // Stay in sync with Settings preferences (autoUpdate & offlineOnly) without reloading.
  useEffect(() => {
    const unsubscribe = subscribeStudyPreferences(setStudyPrefs)
    const controller = new AbortController()
    fetchPreferences({ signal: controller.signal })
      .then(({ preferences: loaded }) => setStudyPrefs(loaded))
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setPrefsLoading(false)
      })
    return () => {
      unsubscribe()
      controller.abort()
    }
  }, [])

  // Load configured catalog sources quietly so the header button reflects custom publisher feeds.
  const refreshCatalogSources = useCallback(async () => {
    try {
      setCatalogSources(await listCatalogSources())
    } catch {
      // Catalog sources dialog retries on open.
    }
  }, [])
  useEffect(() => { void refreshCatalogSources() }, [refreshCatalogSources])

  // Online maps are checked once when the Library opens, so their badge tells the truth.
  useEffect(() => {
    if (library.loading || prefsLoading || offlineOnly || !online || liveCheckStarted.current) return
    const live = library.entries.filter((entry) => entry.resource.delivery === 'live' && ['unchecked', 'unavailable'].includes(entry.state.status))
    if (live.length === 0) return
    liveCheckStarted.current = true
    for (const entry of live) void library.runAction(entry.resource.id, 'check').catch(() => undefined)
  }, [library, offlineOnly, online, prefsLoading])

  const tabEntries = useMemo(() => library.entries.filter((entry) => inLibraryTab(entry, tab)), [library.entries, tab])
  // The words narrow first, so each subject chip counts what choosing it would show.
  const matchingEntries = useMemo(() => tabEntries.filter((entry) => matchesLibraryText(entry, text)), [tabEntries, text])
  const onNovelShelf = filter === NOVELS_SHELF_ID
  const novelFilters = useMemo(() => novelFilterOptions(matchingEntries, novelRegion, novelEra), [matchingEntries, novelEra, novelRegion])
  const visibleEntries = useMemo(() => matchingEntries.filter((entry) => matchesLibraryFilter(entry, filter) && (!onNovelShelf || matchesNovelFilters(entry, novelRegion, novelEra))), [filter, novelEra, novelRegion, onNovelShelf, matchingEntries])
  const groups = useMemo(
    () => buildLibraryGroups(visibleEntries, filter !== UPDATES_FILTER ? { companionPool: library.entries } : undefined),
    [filter, library.entries, visibleEntries],
  )
  const subjectOptions = useMemo(() => librarySubjectOptions(library.entries, matchingEntries, filter), [filter, library.entries, matchingEntries])
  const inspected = inspectedId ? library.entries.find((entry) => entry.resource.id === inspectedId) : undefined
  const onDevice = countOnDevice(library.entries)

  // ✕, Escape, or the drawer's scrim: the panel closes and nothing is selected. A stable
  // identity, so the shell's focus handling runs once per open and close.
  const closePanel = useCallback(() => {
    setInspectedId(null)
    setConfirmingRemoval(null)
  }, [])

  const openTab = (next: LibraryTab) => {
    if (next === tab) return
    if (next === 'get' && filter === UPDATES_FILTER) setFilter(ALL_SUBJECTS)
    const target: AppRoute = { view: 'library', libraryTab: next === 'get' ? 'get' : undefined, from: route.from, fromLabel: route.fromLabel }
    onNavigate(target, { mode: 'replace', title: next === 'get' ? 'Library · Get more' : 'Library' })
  }

  const showingUpdates = tab === 'device' && filter === UPDATES_FILTER
  const showUpdates = () => {
    setText('')
    setFilter(UPDATES_FILTER)
    if (tab !== 'device') openTab('device')
  }

  const clearFilters = () => {
    setFilter(ALL_SUBJECTS)
    setNovelRegion(ANYWHERE)
    setNovelEra(ANY_TIME)
    setText('')
  }

  // A row's panel keeps the row's work unfolded, so the row stays where the reader found it
  // (and takes focus back when the panel closes) whatever the filter does next.
  const inspect = (entry: ResourceEntry) => {
    setInspectedId(entry.resource.id)
    const work = entry.resource.work
    if (work) setUnfoldedWorks((current) => current.has(work.id) ? current : new Set(current).add(work.id))
  }

  // A link to one item (#/library?item=<id>) lands on it: the tab that holds it, nothing
  // filtered away, the row in view and its panel open with its one action. The request is
  // then dropped from the address, so closing the panel closes it for good.
  const revealedId = useRef<string | null>(null)
  useEffect(() => {
    const item = route.libraryItem
    if (!item) return
    const entry = library.entries.find((candidate) => candidate.resource.id === item)
    if (!entry) return
    clearFilters()
    if (isCompanionEvidence(entry)) {
      const workId = entry.resource.work?.id
      const parentEdition = library.entries.find(
        (candidate) => candidate.resource.work?.id === workId && candidate.resource.kind !== 'evidence' && isOnDevice(candidate),
      ) ?? library.entries.find(
        (candidate) => candidate.resource.work?.id === workId && candidate.resource.kind !== 'evidence',
      )
      if (parentEdition) {
        revealedId.current = parentEdition.resource.id
      }
      const holder: LibraryTab = parentEdition && isOnDevice(parentEdition) ? 'device' : 'get'
      onNavigate({ view: 'library', libraryTab: holder === 'get' ? 'get' : undefined, from: route.from, fromLabel: route.fromLabel }, { mode: 'replace', title: holder === 'get' ? 'Library · Get more' : 'Library' })
      return
    }
    inspect(entry)
    revealedId.current = item
    const holder: LibraryTab = inLibraryTab(entry, 'get') ? 'get' : 'device'
    onNavigate({ view: 'library', libraryTab: holder === 'get' ? 'get' : undefined, from: route.from, fromLabel: route.fromLabel }, { mode: 'replace', title: holder === 'get' ? 'Library · Get more' : 'Library' })
  }, [route.libraryItem, library.entries])
  useEffect(() => {
    if (!revealedId.current || route.libraryItem) return
    document.getElementById(`library-resource-${revealedId.current}`)?.scrollIntoView({ block: 'center' })
    revealedId.current = null
  })

  // Hiding a work's editions and companions also closes the panel of one of them, whose row
  // has just gone out of view; focus stays on the toggle.
  const toggleWork = (item: LibraryWorkItem) => {
    const folding = unfoldedWorks.has(item.id)
    const containsInspected = item.editionBuckets.some((bucket) => bucket.entries.some((entry) => entry.resource.id === inspectedId))
      || item.companions.some((entry) => entry.resource.id === inspectedId)
    if (folding && containsInspected) closePanel()
    setUnfoldedWorks((current) => {
      const next = new Set(current)
      if (folding) next.delete(item.id)
      else next.add(item.id)
      return next
    })
  }

  // --- adding, pausing, updating --------------------------------------------------------

  const handleOfferPublisherFolder = async (entry: ResourceEntry, { silent = false } = {}) => {
    const result = await library.offerPublisherFolder(entry.resource.id, undefined, { silent })
    const copied = 'copied' in result ? (result.copied as string[] | undefined)?.length ?? 0 : 0
    announcePublisherCopy(entry, result.payload, copied)
  }

  const announcePublisherCopy = (entry: ResourceEntry, payload: ResourceState | Partial<ResourceState>, copiedCount: number) => {
    const status = payload.status ?? entry.state.status
    const remaining = Array.isArray(payload.failure?.details?.remainingFiles) ? payload.failure.details.remainingFiles.length : 0
    if (['queued', 'downloading', 'paused', 'verifying', 'activating', 'installed'].includes(status ?? '')) {
      setAnnouncement(`Copied ${copiedCount === 1 ? '1 reviewed file' : `${copiedCount} reviewed files`}. Continuing ${entry.resource.title}.`)
      return
    }
    if (remaining > 0) {
      setAnnouncement(`Copied ${copiedCount === 1 ? '1 file' : `${copiedCount} files`} from Downloads. ${remaining === 1 ? '1 file is still needed.' : `${remaining} files are still needed.`}`)
      return
    }
    setAnnouncement(`Copied ${copiedCount === 1 ? '1 file' : `${copiedCount} files`}. ${payload.failure ? sanitizeLibraryError(payload.failure.message, `${entry.resource.title} is ${statusWords(status)}.`) : `${entry.resource.title} is ${statusWords(status)}.`}`.trim())
  }

  // A reviewed file the publisher only hands out by hand is copied from Downloads as soon as
  // it is there, once per resource. Keep the id in autoCopyStarted on error so a missing
  // ~/Downloads folder or non-transient HTTP 400 never spins in a retry loop or flashes a
  // spurious banner on every poll; the user can still retry manually with Copy from Downloads.
  useEffect(() => {
    for (const entry of library.entries) {
      if (!fileRecovery(entry)) continue
      if (library.busyResource === entry.resource.id) continue
      if (autoCopyStarted.current.has(entry.resource.id)) continue
      autoCopyStarted.current.add(entry.resource.id)
      void handleOfferPublisherFolder(entry, { silent: true }).catch(() => undefined)
    }
    // handleOfferPublisherFolder reads the latest library through its own closure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library.busyResource, library.entries])

  // Add, Pause, Resume, Try again, and each step of a reviewed update. An update is adopted
  // only after the reader has seen what changed, step by step from the panel.
  const handleResourceAction = async (entry: ResourceEntry) => {
    const { id, title } = entry.resource
    if (entry.resource.delivery === 'live') {
      if (offlineOnly) {
        setAnnouncement('Offline-only mode is on. Turn it off in Settings to check online maps.')
        showToast({
          message: OFFLINE_ONLY_REASON,
          action: { label: 'Settings', onAct: () => shell.openRoute({ view: 'settings', settingsTab: 'privacy' }) },
        })
        return
      }
      const result = await library.runAction(id, 'check')
      setAnnouncement(result.payload.failure ? `${title} can’t be reached right now.` : `${title} is online.`)
      return
    }
    if (entry.state.status === 'downloading' || entry.state.status === 'queued') {
      await library.runAction(id, 'pause')
      setAnnouncement(`${title} paused.`)
      return
    }
    if (entry.state.status === 'update-available') {
      const comparison = entry.state.updateComparison
      const localOnly = isLocalOnlyUpdate(entry)
      if (comparison?.staged) {
        // The newer publisher file is downloaded and checked: adopt it as the new version.
        const accepted = await library.runAction(id, 'accept-update')
        setAnnouncement(accepted.payload.status === 'installed'
          ? `${title} is updated.`
          : accepted.payload.failure
            ? `Updating ${title} did not work. ${sanitizeLibraryError(accepted.payload.failure.message, 'Try again later.')}`
            : `${title} is ${statusWords(accepted.payload.status ?? entry.state.status)}.`)
        return
      }
      if (offlineOnly && !localOnly) {
        setAnnouncement('Offline-only mode is on. Turn it off in Settings to check for updates.')
        showToast({
          message: OFFLINE_ONLY_REASON,
          action: { label: 'Settings', onAct: () => shell.openRoute({ view: 'settings', settingsTab: 'privacy' }) },
        })
        return
      }
      if (comparison?.changedAssets?.length && comparison.canStage) {
        // The publisher changed the file since it was reviewed: download the current bytes,
        // check them, and show exactly what changed before anything is adopted.
        const staged = await library.runAction(id, 'stage-update')
        setAnnouncement(staged.payload.updateComparison?.staged
          ? `The newer ${title} file downloaded and passed its check. See what changed, then accept it.`
          : `Downloading the newer ${title} file did not work. ${sanitizeLibraryError(staged.payload.failure?.message, 'Check the connection and try again.')}`)
        return
      }
      if (isCatalogVersionUpdate(entry) || (comparison?.remoteAssets && !comparison.changedAssets?.length)) {
        const accepted = await library.runAction(id, 'retry', { acceptPublishedVersion: true })
        setAnnouncement(accepted.payload.status === 'installed'
          ? `${title} is updated.`
          : ['queued', 'downloading', 'verifying', 'activating', 'indexing'].includes(accepted.payload.status ?? '')
            ? `Updating ${title}.`
            : `${title} is ${statusWords(accepted.payload.status ?? entry.state.status)}.`)
        return
      }
      const compared = await library.runAction(id, 'compare-update')
      setAnnouncement(compared.payload.failure
        ? `${title}: the publisher could not be checked. ${sanitizeLibraryError(compared.payload.failure.message, 'Try again later.')}`
        : compared.payload.updateComparison?.changedAssets?.length
          ? `The publisher changed the ${title} file. What changed is under Verification & details.`
          : `${title}: the publisher was checked.`)
      return
    }
    if (entry.state.status === 'error' && fileRecovery(entry)) {
      await handleOfferPublisherFolder(entry)
      return
    }
    if (offlineOnly && resourceActionNeedsNetwork(entry)) {
      setAnnouncement('Offline-only mode is on. Turn it off in Settings to download books or maps.')
      showToast({
        message: OFFLINE_ONLY_REASON,
        action: { label: 'Settings', onAct: () => shell.openRoute({ view: 'settings', settingsTab: 'privacy' }) },
      })
      return
    }
    if (entry.state.status === 'available' && needsLicenseAcceptance(entry.resource)) {
      setPendingLicenseEntry(entry)
      return
    }
    const action = entry.state.status === 'available' ? 'acquire' : 'retry'
    const result = await library.runAction(id, action)
    let companionStarted = false
    if (
      (action === 'acquire' || action === 'retry')
      && result.response.ok
      && !offlineOnly
      && online
    ) {
      const missingCompanions = companionResourcesToAcquire(entry, library.entries)
      for (const companion of missingCompanions) {
        companionStarted = true
        void library.runAction(companion.resource.id, 'acquire').catch(() => undefined)
      }
    }
    const companionSuffix = entry.resource.id === 'world-history-atlas'
      ? 'with coastlines and land'
      : 'with people and places'
    setAnnouncement(['queued', 'downloading'].includes(result.payload.status ?? '')
      ? companionStarted
        ? `Downloading ${title} ${companionSuffix}.`
        : `Downloading ${title}.`
      : `${title} is ${statusWords(result.payload.status ?? entry.state.status)}.`)
  }

  const act = (entry: ResourceEntry) => void handleResourceAction(entry).catch(() => undefined)
  const copyFromDownloads = (entry: ResourceEntry) => void handleOfferPublisherFolder(entry).catch(() => undefined)

  const removeResource = async (entry: ResourceEntry) => {
    const { id, title } = entry.resource
    setRemovingIds((current) => new Set(current).add(id))
    setConfirmingRemoval(null)
    setAnnouncement(`Removing ${title}…`)
    try {
      if (isLocalPack(entry.resource)) {
        await removeLocalPack(id)
        await Promise.all([library.refresh(), reloadCorpora()])
        notifyInstalledWorldsChanged()
        if (inspectedId === id) closePanel()
        showToast({ message: `${title} removed from this device` })
        return
      }
      const result = await library.runAction(id, 'remove', { confirmDependencies: true })
      // A removal the server held back says so; a failed request shows the page's problem
      // banner (runAction).
      if (result.response.ok) {
        void reloadCorpora()
        notifyInstalledWorldsChanged()
        showToast({ message: `${title} removed from this device` })
      } else {
        showToast({ message: `${title} was not removed. Try again.`, tone: 'warning' })
      }
    } catch (error) {
      const detail = sanitizeLibraryError(error instanceof Error ? error.message : String(error), 'Try again.')
      showToast({ message: `${title} was not removed. ${detail}`, tone: 'warning' })
    } finally {
      setRemovingIds((current) => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
    }
  }

  const askLocalRemoval = (entry: ResourceEntry) => {
    inspect(entry)
    setConfirmingRemoval(entry.resource.id)
  }

  const acceptAndDownloadLicense = async () => {
    if (!pendingLicenseEntry || acceptingLicense) return
    const target = pendingLicenseEntry
    setAcceptingLicense(true)
    try {
      await acceptResourceLicense(target.resource.id, target.resource.license?.sha256)
      await library.refresh()
      setPendingLicenseEntry(null)
      await library.runAction(target.resource.id, 'acquire')
      setAnnouncement(`Accepted license and started downloading ${target.resource.title}.`)
    } catch (error) {
      const detail = sanitizeLibraryError(error instanceof Error ? error.message : String(error), 'Could not accept that license.')
      showToast({ message: detail, tone: 'warning' })
    } finally {
      setAcceptingLicense(false)
    }
  }

  const handleLocalImported = async (result: LocalPackImportResult) => {
    await Promise.all([library.refresh(), reloadCorpora()])
    notifyInstalledWorldsChanged()
    setAnnouncement(`${result.pack.title} added to your local library.`)
  }

  const openImportedInReading = (result: LocalPackImportResult) => {
    setImportModalOpen(false)
    if (result.corpusId) {
      shell.openRoute({
        view: 'reading',
        corpusId: result.corpusId,
        workId: result.workId,
        edition: result.editionId,
      })
    } else {
      shell.navigate('reading')
    }
  }

  const extractingEntry = extractingEntryId
    ? library.entries.find((entry) => entry.resource.id === extractingEntryId) ?? null
    : null

  const handleExtractionFinished = useCallback(async (job: LocalExtractionJob) => {
    await Promise.all([library.refresh(), reloadCorpora()])
    setAnnouncementState((current) => ({ id: current.id + 1, text: `Found ${job.foundPeople} people and ${job.foundPlaces} places.` }))
  }, [library, reloadCorpora])

  const openExtractedInReading = (job: LocalExtractionJob) => {
    setExtractingEntryId(null)
    shell.openRoute({
      view: 'reading',
      corpusId: job.corpusId,
      workId: job.workId,
      edition: job.editionId,
    })
  }

  const openExtractedOnAtlas = (job: LocalExtractionJob) => {
    setExtractingEntryId(null)
    shell.openRoute(
      job.firstAddress
        ? { view: 'atlas', source: { kind: 'passage', corpusId: job.corpusId, address: job.firstAddress } }
        : { view: 'atlas' },
    )
  }

  // "Check for updates": asks each publisher whether a newer version exists. Nothing is
  // downloaded; an update waits in the book's panel until the reader takes it.
  const checkForUpdates = async () => {
    if (checkingUpdates || checkingUpdatesRef.current) return
    if (offlineOnly) {
      showToast({
        message: OFFLINE_ONLY_REASON,
        action: { label: 'Settings', onAct: () => shell.openRoute({ view: 'settings', settingsTab: 'privacy' }) },
      })
      return
    }
    checkingUpdatesRef.current = true
    const installed = library.entries.filter((entry) => entry.resource.delivery === 'download' && !isLocalPack(entry.resource) && entry.state.status === 'installed')
    setCheckingUpdates(true)
    let failed = 0
    const ready: ResourceEntry[] = library.entries.filter((entry) => entry.state.status === 'update-available' && entry.state.activeVersion !== null)
    try {
      for (const entry of installed) {
        try {
          const result = await library.runAction(entry.resource.id, 'compare-update')
          if (result.payload.failure) failed += 1
          else if (result.payload.updateComparison?.available) ready.push(entry)
        } catch {
          failed += 1
        }
      }
    } finally {
      checkingUpdatesRef.current = false
      setCheckingUpdates(false)
    }
    if (ready.length > 0) {
      const first = ready[0]
      showToast({
        message: ready.length === 1 ? `An update is ready for ${first.resource.title}` : `${ready.length} updates are ready`,
        action: { label: 'Show', onAct: () => (ready.length === 1 ? inspect(first) : showUpdates()) },
      })
    } else if (failed > 0) {
      showToast({ message: `${failed === 1 ? 'One book or map' : `${failed} books and maps`} could not be checked. Try again later.`, tone: 'warning' })
    } else {
      showToast({ message: 'Everything is up to date' })
    }
  }

  // The first shelf a new reader can take in one press: a few books and the world map.
  // Failed or paused starter packs stay in the remaining set so a pack error never shrinks
  // the banner's download/disk total, and clicking Download starter set retries them too.
  // Companion evidence packs are fetched automatically alongside their books, never listed as separate starter items.
  const starterEntries = remainingStarterEntries(library.entries)
  const visibleStarterEntries = starterEntries.filter((entry) => !isCompanionEvidence(entry))
  const addStarterSet = () => {
    for (const entry of orderStarterQueue(starterEntries)) {
      const action = entry.state.status === 'error' || entry.state.status === 'paused' ? 'retry' : 'acquire'
      void library.runAction(entry.resource.id, action).catch(() => undefined)
    }
    openTab('get')
  }
  // A series goes in as one press, a book at a time, so a failure stays on the screen. The button
  // goes when the last is on its way, and the keyboard stays with the series' heading.
  const addSeries = async (entries: readonly ResourceEntry[], heading: HTMLElement | null) => {
    heading?.focus()
    for (const entry of entries) await library.runAction(entry.resource.id, 'acquire').catch(() => undefined)
  }
  const nothingHereYet = !library.loading && onDevice.books + onDevice.maps === 0 && library.entries.every((entry) => !ACTIVE_STATUSES.has(entry.state.status))
  const starterSizeSummary = starterSetSizeSummary(starterEntries)
  const starterBanner = nothingHereYet && visibleStarterEntries.length > 0 ? (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b panel-divider bg-study-elevated/60 px-4 py-2.5 sm:px-5">
      <div className="min-w-0 flex-1">
        <p className="text-pretty text-style-body text-study-text">
          New here? Start with {joinTitles(visibleStarterEntries.map((entry) => entry.resource.title))}.
        </p>
        {starterSizeSummary ? (
          <p className="text-style-meta tabular-nums text-study-muted">{starterSizeSummary} · Works offline</p>
        ) : null}
      </div>
      <Button size="compact" tone={tab === 'device' ? 'secondary' : 'primary'} disabled={!online} onClick={addStarterSet}>
        <CloudArrowDownIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
        Download starter set
      </Button>
    </div>
  ) : null

  // Updates ready for installed items: one quiet bar, never a dialog.
  const updatesReady = library.entries.filter((entry) => entry.state.status === 'update-available' && entry.state.activeVersion !== null)
  const localUpdatesReady = updatesReady.filter(isLocalOnlyUpdate)
  const canRunUpdateAll = localUpdatesReady.length > 0 || (online && !offlineOnly)
  const handleAutoUpdateChange = async (checked: boolean) => {
    const previous = studyPrefs
    setStudyPrefs((current) => ({ ...current, autoUpdate: checked }))
    try {
      const saved = await savePreferences({ autoUpdate: checked })
      setStudyPrefs(saved)
    } catch {
      setStudyPrefs(previous)
      showToast({ message: 'Could not save automatic update setting. Try again.', tone: 'warning' })
    }
  }
  const updateAll = async () => {
    if (updatingAll || updatingAllRef.current) return
    if (!canRunUpdateAll) {
      if (offlineOnly) {
        showToast({
          message: OFFLINE_ONLY_REASON,
          action: { label: 'Settings', onAct: () => shell.openRoute({ view: 'settings', settingsTab: 'privacy' }) },
        })
      }
      return
    }
    updatingAllRef.current = true
    setUpdatingAll(true)
    const candidates = online && !offlineOnly ? updatesReady : localUpdatesReady
    const failures: { title: string; reason: string }[] = []
    try {
      for (const entry of candidates) {
        const comparison = entry.state.updateComparison
        try {
          if (comparison?.staged) {
            const accepted = await library.runAction(entry.resource.id, 'accept-update')
            if (accepted.payload.failure) {
              failures.push({
                title: entry.resource.title,
                reason: sanitizeLibraryError(accepted.payload.failure.message, 'Try again later.'),
              })
            }
          } else if (comparison?.changedAssets?.length && comparison.canStage) {
            const staged = await library.runAction(entry.resource.id, 'stage-update')
            if (staged.payload.failure || !staged.payload.updateComparison?.staged) {
              failures.push({
                title: entry.resource.title,
                reason: sanitizeLibraryError(staged.payload.failure?.message, 'Could not verify the newer file.'),
              })
              continue
            }
            const accepted = await library.runAction(entry.resource.id, 'accept-update')
            if (accepted.payload.failure) {
              failures.push({
                title: entry.resource.title,
                reason: sanitizeLibraryError(accepted.payload.failure.message, 'Try again later.'),
              })
            }
          } else {
            const updated = await library.runAction(entry.resource.id, 'retry', { acceptPublishedVersion: true })
            if (updated.payload.failure) {
              failures.push({
                title: entry.resource.title,
                reason: sanitizeLibraryError(updated.payload.failure.message, 'Try again later.'),
              })
            }
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          failures.push({
            title: entry.resource.title,
            reason: sanitizeLibraryError(message, 'Try again later.'),
          })
        }
      }
    } finally {
      updatingAllRef.current = false
      setUpdatingAll(false)
    }
    if (failures.length === 1) {
      showToast({
        message: `Could not update ${failures[0].title}: ${failures[0].reason}`,
        tone: 'warning',
      })
    } else if (failures.length > 1) {
      showToast({
        message: `${failures.length} updates could not finish. ${failures[0].reason}`,
        tone: 'warning',
      })
    }
  }
  const updateBanner = updatesReady.length > 0 ? (
    <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b panel-divider px-4 py-2 sm:px-5">
      <p className="text-style-body text-study-text">{updatesReady.length === 1 ? '1 update available' : `${updatesReady.length} updates available`}</p>
      <Button size="compact" disabled={!canRunUpdateAll || updatingAll} onClick={() => void updateAll()}>
        {updatingAll ? 'Updating…' : 'Update all'}
      </Button>
      {showingUpdates ? (
        <Button size="compact" tone="ghost" onClick={() => setFilter(ALL_SUBJECTS)}>Show all</Button>
      ) : (
        <Button size="compact" tone="secondary" onClick={showUpdates}>Show updates</Button>
      )}
      <Toggle
        name="update-automatically"
        label="Update automatically"
        checked={studyPrefs.autoUpdate}
        onChange={(checked) => void handleAutoUpdateChange(checked)}
      />
    </div>
  ) : null

  // --- the header ---------------------------------------------------------------------------
  const updateCheckable = library.entries.some((entry) => entry.resource.delivery === 'download' && !isLocalPack(entry.resource) && entry.state.status === 'installed')
  // What is here and Check for updates: under the title on wider screens; on phones it scrolls
  // with the shelf, so the bar that stays on screen is only the app's own title and the tabs.
  const statusLine = (className: string) => (
    <p className={`text-pretty text-style-body text-study-muted ${className}`}>
      {library.loading ? 'Looking at what is on this device…' : deviceCountLine(onDevice)}
      {!library.loading && updateCheckable ? (
        <>
          {' · '}
          {offlineOnly ? (
            OFFLINE_ONLY_REASON
          ) : !online ? (
            'Checking for updates needs a connection'
          ) : checkingUpdates ? (
            <span role="status">Checking for updates…</span>
          ) : (
            <button
              type="button"
              onClick={() => void checkForUpdates()}
              className="rounded-sm text-study-text underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
            >
              Check for updates
            </button>
          )}
        </>
      ) : null}
    </p>
  )
  const customSourceCount = catalogSources.filter((source) => !source.builtIn).length
  const header = (
    <div className="flex min-w-0 flex-col gap-3 px-4 py-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3 sm:px-5 sm:py-3">
      <div className={mergeClassNames('min-w-0 flex-1', phoneChrome && 'sr-only')}>
        {/* Only phone-portrait renders PhoneTopBar ("Library") above this bar; keep h1 visible on all rail layouts. */}
        <h1 className={mergeClassNames('text-xl font-medium text-study-ink', phoneChrome && 'sr-only')}>Library</h1>
        {statusLine('max-sm:hidden')}
      </div>
      <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
        <Button size="compact" tone="secondary" onClick={() => setImportModalOpen(true)}>
          <DocumentPlusIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          Add local book or pack
        </Button>
        <Button size="compact" tone="ghost" onClick={() => setSourcesModalOpen(true)}>
          <GlobeAltIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          Catalog sources
          {customSourceCount > 0 ? (
            <span className="tabular-nums text-study-muted">({customSourceCount})</span>
          ) : null}
        </Button>
        <SegmentedControl label="Library" options={TAB_OPTIONS} value={tab} onChange={openTab} className="flex-wrap" />
      </div>
    </div>
  )

  // --- the panel ----------------------------------------------------------------------------
  const inspectedSiblings = inspected ? tierGroupSiblings(inspected, library.entries) : []
  const panel = inspected ? (
    <LibraryPanel
      entry={inspected}
      tierSiblings={inspectedSiblings}
      busy={library.busyResource === inspected.resource.id}
      busyResource={library.busyResource}
      offlineOnly={offlineOnly}
      online={online}
      worldHistoryMapInstalled={worldHistoryMapInstalled}
      worldHistoryMapSize={worldHistoryMapSize}
      removing={removingIds.has(inspected.resource.id)}
      removalConsequence={removalConsequenceIn(inspected, library.entries)}
      confirmingRemoval={confirmingRemoval === inspected.resource.id}
      onUse={() => openResource(inspected)}
      onReadEdition={readEdition}
      onAct={() => act(inspected)}
      onSwitchTier={(target) => act(target)}
      onCopyFromDownloads={() => copyFromDownloads(inspected)}
      onAskRemoval={() => setConfirmingRemoval(inspected.resource.id)}
      onCancelRemoval={() => setConfirmingRemoval(null)}
      onExtractLocal={isLocalPack(inspected.resource) && inspected.resource.kind === 'corpus'
        ? () => setExtractingEntryId(inspected.resource.id)
        : undefined}
      onRemove={() => void removeResource(inspected).catch(() => undefined)}
    />
  ) : null

  // --- the shelf ----------------------------------------------------------------------------
  const textFiltered = text.trim().length > 0
  const filtered = filter !== ALL_SUBJECTS || textFiltered
  const renderRow = (entry: ResourceEntry, headingLevel: HeadingLevel, nested = false, tierGroupVariants?: readonly ResourceEntry[]) => {
    const siblings = tierGroupSiblings(entry, library.entries)
    const installedSibling = installedTierSibling(entry, library.entries)
    return (
      <LibraryRow
        key={tierGroupVariants ? `tier-group:${entry.resource.tierGroup ?? entry.resource.id}` : entry.resource.id}
        entry={entry}
        tab={tab}
        headingLevel={headingLevel}
        nested={nested}
        tierSiblings={siblings}
        tierVariants={tierGroupVariants}
        installedTierSibling={installedSibling}
        worldHistoryMapInstalled={worldHistoryMapInstalled}
        worldHistoryMapSize={worldHistoryMapSize}
        busy={library.busyResource === entry.resource.id}
        busyResource={library.busyResource}
        inspected={inspected?.resource.id === entry.resource.id}
        offlineOnly={offlineOnly}
        online={online}
        removing={removingIds.has(entry.resource.id)}
        onInspect={() => inspect(entry)}
        onUse={() => openResource(entry)}
        onReadEdition={readEdition}
        onAct={() => act(entry)}
        onSelectTierVariant={(variant) => {
          if (variant.resource.tierGroup) {
            setSelectedTierByGroup((current) => ({ ...current, [variant.resource.tierGroup!]: variant.resource.id }))
          }
          if (inspectedId && tierGroupVariants?.some((candidate) => candidate.resource.id === inspectedId)) {
            setInspectedId(variant.resource.id)
          }
        }}
        onSwitchTier={(target) => act(target)}
        onCopyFromDownloads={() => copyFromDownloads(entry)}
        onExtractLocal={isLocalPack(entry.resource) && entry.resource.kind === 'corpus'
          ? () => setExtractingEntryId(entry.resource.id)
          : undefined}
        onAskLocalRemoval={isLocalPack(entry.resource) ? () => askLocalRemoval(entry) : undefined}
      />
    )
  }
  const renderCollapsedItem = (item: CollapsedLibraryItem, level: HeadingLevel) => {
    if (item.kind === 'resource') return renderRow(item.entry, level)
    if (item.kind === 'tier-group') {
      const chosenId = selectedTierByGroup[item.tierGroup]
      const chosen = item.variants.find((variant) => variant.resource.id === chosenId) ?? item.primary
      return renderRow(chosen, level, false, item.variants)
    }
    // A long work starts folded unless the reader unfolded it (opening one of
    // its editions unfolds it too), is filtering by words or Updates, or has an
    // active download/indexing job inside it.
    const hasActiveEntry = item.editionBuckets.some((bucket) => bucket.entries.some((entry) => ACTIVE_STATUSES.has(entry.state.status)))
    const foldable = isWorkFoldable(item, { textFiltered, filter, hasActiveEntry })
    return (
      <LibraryWork
        key={item.id}
        item={item}
        busyResource={library.busyResource}
        offlineOnly={offlineOnly}
        online={online}
        headingLevel={level}
        foldable={foldable}
        folded={foldable && !unfoldedWorks.has(item.id)}
        onAct={act}
        onCopyFromDownloads={copyFromDownloads}
        onToggle={() => toggleWork(item)}
        renderRow={(rowEntry, rowLevel, rowNested) => renderRow(rowEntry, rowLevel, rowNested)}
      />
    )
  }
  let shelf: ReactNode
  if (library.loading) {
    shelf = <div role="status" className="grid min-h-64 place-items-center text-style-body text-study-muted">Loading your library…</div>
  } else if (visibleEntries.length === 0) {
    shelf = (
      <EmptyShelf
        tab={tab}
        filtered={filtered}
        filterLabel={filter === ALL_SUBJECTS ? null : subjectOptions.find((option) => option.value === filter)?.label ?? null}
        text={text.trim()}
        onClearFilters={clearFilters}
        onGetMore={() => openTab('get')}
        onAddLocal={() => setImportModalOpen(true)}
      />
    )
  } else {
    shelf = (
      <div className="grid gap-10">
        {groups.map((group) => (
          <section key={group.id} aria-labelledby={`library-group-${group.id}`} className="grid gap-2">
            <h2 id={`library-group-${group.id}`} className="text-balance text-xl font-medium text-study-ink">{group.label}</h2>
            <p className="max-w-[72ch] text-pretty text-style-body text-study-muted">{group.description}</p>
            {group.sections.map((section, sectionIndex) => {
              const collapsedItems = collapseTierGroupItems(section.items)
              const showMapSubgroups = group.id === 'maps' && !section.online && !textFiltered
              if (showMapSubgroups) {
                const mapSubgroups = groupMapShelfItems(collapsedItems)
                return (
                  <div key={section.id} className="grid gap-6 pt-2">
                    {mapSubgroups.map((subgroup) => (
                      <div key={subgroup.id} className="grid gap-1.5">
                        <h3 id={`library-map-subgroup-${subgroup.id}`} className="text-style-label text-study-muted">{subgroup.label}</h3>
                        <ul role="list" aria-labelledby={`library-map-subgroup-${subgroup.id}`} className="divide-y divide-study-ink/8 border-y panel-divider">
                          {subgroup.items.map((item) => renderCollapsedItem(item, 4))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )
              }
              return (
                <div key={section.id} className={section.online && sectionIndex > 0 ? 'mt-4 grid gap-1.5 border-t panel-divider pt-5' : 'grid gap-1 pt-2'}>
                  {section.label ? (
                    <div className="grid gap-0.5">
                      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <h3 id={`library-section-${section.id}`} tabIndex={-1} className="text-style-label focus:outline-none">{section.label}</h3>
                        {section.series ? <AddSeriesButton entries={library.entries} seriesId={section.id} title={section.label} online={online} onAdd={(entries) => void addSeries(entries, document.getElementById(`library-section-${section.id}`))} /> : null}
                      </div>
                      {section.online ? (
                        <p className="text-pretty text-style-meta text-study-muted">Used over an internet connection — nothing is downloaded to this device.</p>
                      ) : null}
                    </div>
                  ) : null}
                  <ul role="list" className="divide-y divide-study-ink/8 border-y panel-divider">
                    {collapsedItems.map((item) => renderCollapsedItem(item, section.label ? 4 : 3))}
                  </ul>
                </div>
              )
            })}
          </section>
        ))}
      </div>
    )
  }

  return (
    <ApplicationShell header={<>{header}{updateBanner}{starterBanner}</>} inspector={panel} inspectorLabel={inspected?.resource.title} onCloseInspector={closePanel}>
      {/* Announcements live on the document body so the shell's inert page, while a drawer is
          open, cannot silence how an addition turns out. */}
      {typeof document !== 'undefined'
        ? createPortal(
            <>
              <div className="sr-only" aria-live="polite" aria-atomic="true"><span key={announcement.id}>{announcement.text}</span></div>
              <div className="sr-only" role="alert" aria-atomic="true"><span key={assertiveAnnouncement.id}>{assertiveAnnouncement.text}</span></div>
            </>,
            document.body,
          )
        : null}
      <div className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
        {!library.loading && !(tab === 'device' && tabEntries.length === 0) ? (
          <div className="grid gap-3">
            {statusLine('sm:hidden')}
            <SearchField label="Filter books and maps" name="library-filter" placeholder="Filter books and maps" value={text} onChange={setText} />
            {/* Clean wrapping warm pills on desktop; scrollbar-free horizontal strip on mobile. */}
            <div
              role="group"
              aria-label="Subjects"
              className="-m-1 flex min-w-0 gap-1.5 overflow-x-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible"
            >
              {subjectOptions.map((option) => {
                const selected = filter === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setFilter(option.value)}
                    className={selected
                      ? 'min-h-9 shrink-0 rounded-full bg-study-accent-soft px-3.5 py-1.5 text-style-body font-medium text-study-accent-text inset-ring inset-ring-study-accent/25 focus-visible:outline-2 focus-visible:outline-study-accent max-sm:min-h-11 max-sm:py-2'
                      : 'min-h-9 shrink-0 rounded-full bg-study-elevated px-3.5 py-1.5 text-style-body text-study-muted inset-ring inset-ring-study-ink/8 hover:bg-study-subtle hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent max-sm:min-h-11 max-sm:py-2'}
                  >
                    {option.label}
                    <span className={selected ? 'ms-2 tabular-nums text-study-accent-text/75' : 'ms-2 tabular-nums text-study-faint'}>{option.count}</span>
                  </button>
                )
              })}
            </div>
            {onNovelShelf ? (
              <div className="grid gap-2">
                <FilterChips label="Set in" options={novelFilters.regions} value={novelRegion} onChange={setNovelRegion} />
                <FilterChips label="Set when" options={novelFilters.eras} value={novelEra} onChange={setNovelEra} />
              </div>
            ) : null}
          </div>
        ) : (
          statusLine('sm:hidden')
        )}
        {offlineOnly ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-study-elevated px-4 py-2.5 text-style-body text-study-muted inset-ring inset-ring-study-ink/8">
            <p className="text-pretty">Offline-only mode is on. Turn it off in Settings to check online maps or updates.</p>
            <Button size="compact" tone="ghost" onClick={() => shell.openRoute({ view: 'settings', settingsTab: 'privacy' })}>
              Settings
            </Button>
          </div>
        ) : tab === 'get' && !online ? (
          <p className="text-pretty text-style-body text-study-muted">You’re offline. {OFFLINE_ADD_REASON}.</p>
        ) : null}
        {library.problem ? (
          <div className="rounded-xl bg-study-danger/10 p-4 text-style-body text-study-danger-text inset-ring inset-ring-study-danger/20" role="alert">
            {sanitizeLibraryError(library.problem, 'Could not complete that library action. Try again.')}
          </div>
        ) : null}
        {shelf}
      </div>
      {importModalOpen ? (
        <LocalBookImportModal
          onClose={() => setImportModalOpen(false)}
          onImported={handleLocalImported}
          onOpenInReading={openImportedInReading}
        />
      ) : null}
      {extractingEntry ? (
        <LocalExtractionModal
          entry={extractingEntry}
          onClose={() => setExtractingEntryId(null)}
          onCompleted={handleExtractionFinished}
          onOpenInReading={openExtractedInReading}
          onOpenOnAtlas={openExtractedOnAtlas}
        />
      ) : null}
      {sourcesModalOpen ? (
        <CatalogSourcesModal
          sources={catalogSources}
          online={online}
          offlineOnly={offlineOnly}
          onClose={() => setSourcesModalOpen(false)}
          onSourcesChanged={async (nextSources) => {
            setCatalogSources(nextSources)
            await Promise.all([library.refresh(), reloadCorpora()])
          }}
        />
      ) : null}
      {pendingLicenseEntry ? (
        <LicenseAcceptanceModal
          entry={pendingLicenseEntry}
          busy={acceptingLicense}
          onCancel={() => setPendingLicenseEntry(null)}
          onAccept={() => void acceptAndDownloadLicense()}
        />
      ) : null}
    </ApplicationShell>
  )
}

// --- a work ------------------------------------------------------------------------------

type HeadingLevel = 3 | 4 | 5 | 6

// "37 people, 74 places and 2 events are marked in the text." Kinds the pack has none of are left out.
function foundNamesSummary(names: { people: number; places: number; events: number; groups: number }): string {
  const parts = ([
    [names.people, 'person', 'people'],
    [names.places, 'place', 'places'],
    [names.events, 'event', 'events'],
    [names.groups, 'group', 'groups'],
  ] as const).filter(([count], index) => count > 0 || index < 2).map(([count, one, many]) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`)
  const listed = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]
  return `${listed} are marked in the text.`
}

function deeper(level: HeadingLevel): HeadingLevel {
  return level === 3 ? 4 : level === 4 ? 5 : 6
}

function Heading({ level, ...headingAttributes }: { level: HeadingLevel } & HTMLAttributes<HTMLHeadingElement>) {
  if (level === 3) return <h3 {...headingAttributes} />
  if (level === 4) return <h4 {...headingAttributes} />
  if (level === 5) return <h5 {...headingAttributes} />
  return <h6 {...headingAttributes} />
}

// One title with everything that belongs to it: "62 editions in 49 languages" and its editions
// by language. Automatically managed companion evidence packs stay out of the shelf as fetch
// rows and only surface a quiet work-level status or recovery note when downloading, indexing,
// paused, or errored.
function LibraryWork({ busyResource, foldable, folded, headingLevel, item, offlineOnly, onAct, onCopyFromDownloads, onToggle, online, renderRow }: {
  busyResource: string | null
  foldable: boolean
  folded: boolean
  headingLevel: HeadingLevel
  item: LibraryWorkItem
  offlineOnly: boolean
  onAct: (entry: ResourceEntry) => void
  onCopyFromDownloads: (entry: ResourceEntry) => void
  onToggle: () => void
  online: boolean
  renderRow: (entry: ResourceEntry, headingLevel: HeadingLevel, nested?: boolean) => ReactNode
}) {
  const headingId = useId()
  const editionsId = useId()
  const contents = workContentsLine(item)
  const updateCount = workUpdateCount({ editionBuckets: item.editionBuckets, companions: [] })
  const bucketLevel = deeper(headingLevel)
  const renderBucket = (bucket: LibraryBucket) => (
    <div key={bucket.id} className="grid gap-1 pt-2">
      {bucket.label ? <Heading level={bucketLevel} className="text-style-label">{bucket.label}</Heading> : null}
      <ul role="list" className="divide-y divide-study-ink/8">
        {bucket.entries.map((entry) => renderRow(entry, bucket.label ? deeper(bucketLevel) : bucketLevel, true))}
      </ul>
    </div>
  )
  return (
    <li>
      <section aria-labelledby={headingId} className="grid gap-1 py-4">
        <div className="grid min-w-0 gap-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Heading level={headingLevel} id={headingId} className="text-balance text-lg font-medium text-study-ink">{item.title}</Heading>
            {folded && updateCount > 0 ? (
              <Badge tone="information">{updateCount === 1 ? 'Update ready' : `${updateCount.toLocaleString('en-US')} updates ready`}</Badge>
            ) : null}
          </div>
          {contents ? (
            <p className="text-style-meta tabular-nums">{contents}</p>
          ) : null}
          {item.companions.map((companion) => (
            <CompanionStatusNote
              key={companion.resource.id}
              companion={companion}
              busy={busyResource === companion.resource.id}
              offlineOnly={offlineOnly}
              online={online}
              onAct={onAct}
              onCopyFromDownloads={onCopyFromDownloads}
            />
          ))}
          {folded ? <p className="max-w-[72ch] text-pretty text-style-body text-study-muted">{languagePreview(item.languages)}</p> : null}
        </div>
        {foldable ? (
          <Button tone="ghost" size="compact" className="-ms-3 justify-self-start" aria-expanded={!folded} aria-controls={editionsId} onClick={onToggle}>
            <ChevronDownIcon aria-hidden="true" className={folded ? 'size-4 shrink-0 fill-current' : 'size-4 shrink-0 rotate-180 fill-current'} />
            {folded
              ? `Show all ${item.editionCount.toLocaleString('en-US')} editions`
              : 'Hide editions'}
          </Button>
        ) : null}
        <div id={editionsId} hidden={folded} className="grid gap-1 border-s-2 panel-divider ps-3 sm:ps-5">
          {item.editionBuckets.map(renderBucket)}
        </div>
      </section>
    </li>
  )
}

function CompanionStatusNote({ busy, companion, offlineOnly, onAct, onCopyFromDownloads, online }: {
  busy: boolean
  companion: ResourceEntry
  offlineOnly: boolean
  onAct: (entry: ResourceEntry) => void
  onCopyFromDownloads: (entry: ResourceEntry) => void
  online: boolean
}) {
  const status = companionWorkStatus(companion)
  if (!status) return null
  if (status.kind === 'active') {
    return (
      <p role="status" data-work-companion-status={companion.resource.id} className="pt-0.5 text-pretty text-style-meta tabular-nums text-study-muted">
        {status.label}
      </p>
    )
  }
  const recovery = fileRecovery(companion)
  const needsNetwork = resourceActionNeedsNetwork(companion)
  const blockedReason = needsNetwork
    ? (offlineOnly ? OFFLINE_ONLY_REASON : !online ? OFFLINE_ADD_REASON : undefined)
    : undefined
  return (
    <div
      role="status"
      data-work-companion-status={companion.resource.id}
      className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1"
    >
      <p className={mergeClassNames('text-pretty text-style-meta', status.kind === 'error' ? 'text-study-danger-text' : 'text-study-muted')}>
        {status.label}
      </p>
      {recovery ? (
        <Button size="compact" tone="secondary" disabled={busy} onClick={() => onCopyFromDownloads(companion)}>
          <FolderIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          {busy ? 'Copying…' : 'Copy from Downloads'}
        </Button>
      ) : (
        <ReasonedButton
          tone="secondary"
          accessibleLabel={`${status.actionLabel} ${companion.resource.title}`}
          disabled={busy || Boolean(blockedReason)}
          reason={blockedReason}
          onClick={() => onAct(companion)}
        >
          {status.kind === 'paused'
            ? <PlayIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
            : <ArrowPathIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />}
          {status.actionLabel}
        </ReasonedButton>
      )}
    </div>
  )
}

// --- a row ------------------------------------------------------------------------------

interface LibraryRowProperties {
  busy: boolean
  busyResource: string | null
  entry: ResourceEntry
  headingLevel: HeadingLevel
  inspected: boolean
  installedTierSibling: ResourceEntry | null
  // Inside a work, under its title: a step smaller.
  nested: boolean
  offlineOnly: boolean
  onAct: () => void
  onAskLocalRemoval?: () => void
  onCopyFromDownloads: () => void
  onExtractLocal?: () => void
  onInspect: () => void
  onReadEdition: (item: LibraryEditionItem) => void
  onSelectTierVariant?: (variant: ResourceEntry) => void
  onSwitchTier: (target: ResourceEntry) => void
  onUse: () => void
  online: boolean
  // Being removed right now: the row stays put and says so until the removal finishes.
  removing: boolean
  tab: LibraryTab
  tierSiblings: readonly ResourceEntry[]
  tierVariants?: readonly ResourceEntry[]
  worldHistoryMapInstalled: boolean
  worldHistoryMapSize: string | null
}

// The editions a book on this device opens one by one, each with its own Read: a resource
// that holds several (the Odyssey's Greek text and translations, the two Eddas).
function readableEditions(entry: ResourceEntry, tab: LibraryTab) {
  if (tab !== 'device' || entry.state.activeVersion === null || libraryUse(entry.resource).kind !== 'read') return null
  return resourceEditionList(entry.resource)
}

// The badge a row or panel shows: "Removing…" while this window removes it, else the usual.
function rowBadge(entry: ResourceEntry, online: boolean, removing: boolean, offlineOnly: boolean): LibraryBadge | null {
  if (removing) return { label: 'Removing…', tone: 'neutral' }
  if (entry.resource.delivery === 'live' && offlineOnly) return { label: 'Offline-only', tone: 'neutral' }
  return libraryBadge(entry, online)
}

// Title (opens the panel), what it holds when that is more than one edition ("2 books:
// Poetic Edda and Prose Edda"; inside a work, the work's own line says it), a one-line
// summary, "eBible.org · 3.3 MB", and the one action: Read, Open, or Show on atlas for what
// is here; Add for what is not. A badge appears only when something is unusual, with its own
// control (Pause, Resume, Try again). The title's id follows the resource, so focus finds the
// row again when its panel closes even if the shelf regrouped it meanwhile.
function FilterChips({ label, onChange, options, value }: { label: string; onChange: (value: string) => void; options: readonly NovelFilterOption[]; value: string }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="-m-1 flex min-w-0 items-center gap-1.5 overflow-x-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible"
    >
      <span className="shrink-0 pe-1 text-style-meta text-study-muted">{label}</span>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={value === option.value
            ? 'min-h-8 shrink-0 rounded-full bg-study-accent-soft px-3 py-1 text-style-body font-medium text-study-accent-text inset-ring inset-ring-study-accent/25 focus-visible:outline-2 focus-visible:outline-study-accent max-sm:min-h-10'
            : 'min-h-8 shrink-0 rounded-full bg-study-elevated px-3 py-1 text-style-body text-study-muted inset-ring inset-ring-study-ink/8 hover:bg-study-subtle hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent max-sm:min-h-10'}
        >
          {option.label}
          <span className={value === option.value ? 'ms-2 tabular-nums text-study-accent-text/75' : 'ms-2 tabular-nums text-study-faint'}>{option.count}</span>
        </button>
      ))}
    </div>
  )
}

// Counts the whole series, whatever the filters show.
function AddSeriesButton({ entries, onAdd, online, seriesId, title }: { entries: readonly ResourceEntry[]; onAdd: (entries: readonly ResourceEntry[]) => void; online: boolean; seriesId: string; title: string }) {
  const series = entries.filter((entry) => entry.resource.shelf?.series?.id === seriesId)
  const missing = series.filter((entry) => entry.state.status === 'available')
  if (missing.length === 0) return null
  const size = formatBytes(missing.reduce((total, entry) => total + (entry.resource.estimatedDownloadBytes ?? 0), 0))
  const books = missing.length === series.length ? `all ${series.length} books` : missing.length === 1 ? 'the last book' : `${missing.length} books`
  return (
    <Button size="compact" tone="secondary" disabled={!online} aria-label={`Download ${books} of ${title}${size ? `, ${size}` : ''}`} onClick={() => onAdd(missing)}>
      <CloudArrowDownIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
      {size ? `Download ${books} · ${size}` : `Download ${books}`}
    </Button>
  )
}

function shortTierOptionLabel(entry: ResourceEntry): string {
  const label = entry.resource.tierLabel?.trim()
  if (label) {
    if (/compact|low/iu.test(label) && entry.resource.tierGroup === 'terrain-relief') return 'Compact'
    if (/default/iu.test(label) && entry.resource.tierGroup === 'terrain-relief') return 'Default (sharp)'
    if (/full historical map/iu.test(label)) return 'Full map'
    if (/dated borders/iu.test(label)) return 'Dated borders'
    return label
  }
  return entry.resource.tier === 'low' ? 'Compact' : entry.resource.title
}

function LibraryRow({ busy, busyResource, entry, headingLevel, inspected, installedTierSibling: installedSibling, nested, offlineOnly, onAct, onAskLocalRemoval, onCopyFromDownloads, onExtractLocal, onInspect, onReadEdition, onSelectTierVariant, onSwitchTier, onUse, online, removing, tab, tierSiblings, tierVariants, worldHistoryMapInstalled, worldHistoryMapSize }: LibraryRowProperties) {
  const badge = rowBadge(entry, online, removing, offlineOnly)
  const recovery = fileRecovery(entry)
  const contents = nested ? null : resourceContentsLine(entry.resource)
  const editionList = readableEditions(entry, tab)
  const namesLabel = resourceNamesBadge(entry.resource.names)
  const mapPurpose = libraryMapPurpose(entry.resource)
  const isOhmOverlayMissingBase = entry.resource.id === 'open-historical-map' && !worldHistoryMapInstalled
  const hasTierSelector = Boolean(tierVariants && tierVariants.length > 1 && onSelectTierVariant)
  const switchCandidate = isOnDevice(entry) ? tierSiblings.find((sibling) => !isOnDevice(sibling)) ?? null : null
  const switchBlockedReason = switchCandidate && resourceActionNeedsNetwork(switchCandidate)
    ? (offlineOnly ? OFFLINE_ONLY_REASON : !online ? OFFLINE_ADD_REASON : undefined)
    : undefined
  return (
    <li className={inspected ? 'bg-study-ink/3' : undefined} data-library-tier-group={hasTierSelector ? entry.resource.tierGroup : undefined}>
      <article className={nested ? 'grid min-w-0 gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start' : 'grid min-w-0 gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start'}>
        <div className="grid min-w-0 gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Heading level={headingLevel} className={nested ? 'min-w-0 text-balance text-base font-medium text-study-ink' : 'min-w-0 text-balance text-lg font-medium text-study-ink'}>
              <button
                type="button"
                id={`library-resource-${entry.resource.id}`}
                aria-expanded={inspected}
                onClick={onInspect}
                className="inline-flex min-h-11 items-center rounded-sm py-1 text-left underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-study-accent"
              >
                {hasTierSelector && entry.resource.tierGroup === 'terrain-relief' ? 'World terrain relief' : entry.resource.title}
              </button>
            </Heading>
            {mapPurpose ? (
              <Badge tone={entry.resource.id === 'lineage' || entry.resource.id === 'world-history-atlas' ? 'accent' : 'neutral'}>
                {mapPurpose.badge}
              </Badge>
            ) : null}
            {isLocalPack(entry.resource) ? <Badge tone="neutral">Local</Badge> : null}
            {isPublisherPack(entry.resource) ? (
              <Badge tone="neutral">{entry.resource.catalogSourceTitle || 'Publisher'}</Badge>
            ) : null}
            {entry.resource.tierLabel && !hasTierSelector ? <Badge tone="neutral">{entry.resource.tierLabel}</Badge> : null}
            {badge ? <LibraryBadgeView badge={badge} /> : null}
            {entry.resource.nonCommercial && !isLocalPack(entry.resource) ? <Badge tone="neutral">Non-commercial</Badge> : null}
          </div>
          {contents ? <p className="text-style-meta tabular-nums">{contents}</p> : null}
          {entry.resource.shelf ? <p className="text-style-meta text-pretty">{novelShelfLine(entry.resource.shelf)}</p> : null}
          <p className="line-clamp-2 max-w-[72ch] text-pretty text-style-body text-study-muted">{entry.resource.summary}</p>
          {isOhmOverlayMissingBase ? (
            <p className="text-pretty text-style-meta text-study-muted">
              Overlay on World history map{worldHistoryMapSize ? ` (${worldHistoryMapSize})` : ''}. Download the base map first to view online historical roads and towns.
            </p>
          ) : null}
          {hasTierSelector && tierVariants ? (
            <div role="group" aria-label={`Download size options for ${entry.resource.title}`} className="flex flex-wrap items-center gap-1.5 pt-1">
              {tierVariants.map((variant) => {
                const selectedVariant = variant.resource.id === entry.resource.id
                const size = formatBytes(variant.resource.estimatedDownloadBytes)
                const optionLabel = shortTierOptionLabel(variant)
                return (
                  <button
                    key={variant.resource.id}
                    type="button"
                    aria-pressed={selectedVariant}
                    onClick={() => onSelectTierVariant?.(variant)}
                    className={mergeClassNames(
                      'min-h-7 rounded-full px-2.5 py-0.5 text-style-meta tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent',
                      selectedVariant
                        ? 'bg-study-accent-soft font-medium text-study-accent-text inset-ring inset-ring-study-accent/30'
                        : 'bg-study-elevated text-study-muted inset-ring inset-ring-study-ink/10 hover:text-study-ink',
                    )}
                  >
                    {size ? `${optionLabel} · ${size}` : optionLabel}
                  </button>
                )
              })}
            </div>
          ) : null}
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-style-meta text-study-muted">
            <span className="tabular-nums">{libraryMetaLine(entry.resource)}</span>
            {namesLabel ? (
              <Badge tone="neutral" className="tabular-nums">
                <UsersIcon aria-hidden="true" className="size-3 shrink-0 fill-current opacity-70" />
                {namesLabel}
              </Badge>
            ) : null}
          </div>
          {!isOnDevice(entry) && installedSibling ? (
            <p className="text-pretty text-style-meta text-study-muted">
              {installedSibling.resource.tierLabel ?? installedSibling.resource.title} is installed on this device; switching replaces it once ready.
            </p>
          ) : null}
          {switchCandidate && tab === 'device' ? (
            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-style-meta text-study-muted">
              <span>
                {ACTIVE_STATUSES.has(switchCandidate.state.status)
                  ? `Switching to ${switchCandidate.resource.tierLabel ?? switchCandidate.resource.title}…`
                  : `Also available: ${switchCandidate.resource.tierLabel ?? switchCandidate.resource.title}`}
              </span>
              {!ACTIVE_STATUSES.has(switchCandidate.state.status) ? (
                <ReasonedButton
                  tone="ghost"
                  accessibleLabel={`Switch to ${switchCandidate.resource.title}`}
                  disabled={busyResource === switchCandidate.resource.id || Boolean(switchBlockedReason)}
                  reason={switchBlockedReason}
                  onClick={() => onSwitchTier(switchCandidate)}
                >
                  Switch to {switchCandidate.resource.tierLabel ?? switchCandidate.resource.title}
                </ReasonedButton>
              ) : null}
            </div>
          ) : null}
          <ResourceProgress state={entry.state} resourceTitle={entry.resource.title} />
          {recovery ? (
            <FileRecovery entry={entry} busy={busy} onCopyFromDownloads={onCopyFromDownloads} />
          ) : entry.resource.delivery === 'live' && offlineOnly ? (
            <p className="pt-1 text-pretty text-style-meta text-study-muted">{OFFLINE_ONLY_REASON}.</p>
          ) : liveServiceUnreachable(entry, online) ? (
            <p className="pt-1 text-pretty text-style-body text-study-danger-text">{LIVE_UNREACHABLE_NOTE}</p>
          ) : entry.state.failure && entry.resource.delivery !== 'live' ? (
            <p className={`pt-1 text-pretty text-style-body ${failureTone(entry)}`}>{failureAction(entry)}</p>
          ) : null}
        </div>
        {recovery ? null : <RowActions entry={entry} tab={tab} busy={busy} hasInstalledTierSibling={installedSibling !== null} isOhmOverlayMissingBase={isOhmOverlayMissingBase} offlineOnly={offlineOnly} online={online} removing={removing} readsByEdition={editionList !== null} onAct={onAct} onAskLocalRemoval={onAskLocalRemoval} onExtractLocal={onExtractLocal} onInspect={onInspect} onUse={onUse} />}
        {editionList ? (
          <EditionReadList heading={editionList.heading} items={editionList.items} resourceTitle={entry.resource.title} disabled={removing || entry.state.status === 'removing'} onRead={onReadEdition} />
        ) : null}
      </article>
    </li>
  )
}

function RowActions({ busy, entry, hasInstalledTierSibling, isOhmOverlayMissingBase = false, offlineOnly, onAct, onAskLocalRemoval, onExtractLocal, onInspect, onUse, online, readsByEdition, removing }: {
  busy: boolean
  entry: ResourceEntry
  hasInstalledTierSibling: boolean
  isOhmOverlayMissingBase?: boolean
  offlineOnly: boolean
  onAct: () => void
  onAskLocalRemoval?: () => void
  onExtractLocal?: () => void
  onInspect: () => void
  onUse: () => void
  online: boolean
  // Each edition has its own Read below the row, so the row has none of its own.
  readsByEdition: boolean
  removing: boolean
  tab: LibraryTab
}) {
  const { status } = entry.state
  const live = entry.resource.delivery === 'live'
  const onDevice = isOnDevice(entry)
  const settling = removing || SETTLING.includes(status) || entry.state.updateComparison?.staging === true
  const buttons: ReactNode[] = []

  // An online map that cannot be reached has nothing to show on the atlas; Check again is
  // its one action. Online maps stay in the "Online maps" section and open directly when online.
  if (live && !offlineOnly && liveServiceUnreachable(entry, online)) {
    buttons.push(<Button key="check" tone="secondary" size="compact" disabled={busy} onClick={onAct} className="max-sm:flex-1">Check again</Button>)
  } else if ((live || onDevice) && !readsByEdition && status !== 'indexing') {
    const use = libraryUse(entry.resource)
    const liveBlockedReason = live ? (offlineOnly ? OFFLINE_ONLY_REASON : !online ? OFFLINE_MAP_REASON : undefined) : undefined
    const useLabel = isOhmOverlayMissingBase ? 'Download base map & show' : use.label
    buttons.push(
      <ReasonedButton key="use" accessibleLabel={`${useLabel} ${entry.resource.title}`} disabled={(live && (!online || offlineOnly)) || status === 'removing' || removing} reason={liveBlockedReason} onClick={onUse}>
        <UseIcon kind={use.kind} />
        {useLabel}
      </ReasonedButton>,
    )
    if (onExtractLocal && isLocalPack(entry.resource)) {
      const hasNames = Boolean(entry.resource.names && entry.resource.names.status !== 'none')
      buttons.push(
        <Button
          key="extract-local"
          tone="secondary"
          size="compact"
          disabled={busy || removing}
          onClick={onExtractLocal}
        >
          <SparklesIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          {hasNames ? 'Update people and places' : 'Find people and places'}
        </Button>,
      )
    }
    if (onAskLocalRemoval && isLocalPack(entry.resource)) {
      buttons.push(
        <Button key="remove-local" tone="ghost" size="compact" disabled={busy || removing} aria-label={`Remove ${entry.resource.title}`} onClick={onAskLocalRemoval}>
          <TrashIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          Remove
        </Button>,
      )
    }
  }

  if (!live && !settling) {
    if (status === 'downloading' || status === 'queued') {
      buttons.push(<Button key="pause" tone="ghost" size="compact" disabled={busy} aria-label={`Pause ${entry.resource.title}`} onClick={onAct}><PauseIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />Pause</Button>)
    } else if (status === 'paused' || status === 'error') {
      const needsNetwork = resourceActionNeedsNetwork(entry)
      const downloadBlockedReason = needsNetwork
        ? (offlineOnly ? OFFLINE_ONLY_REASON : !online ? OFFLINE_ADD_REASON : undefined)
        : undefined
      buttons.push(
        <ReasonedButton key="resume" tone={!onDevice ? 'secondary' : 'ghost'} accessibleLabel={status === 'paused' ? `Resume ${entry.resource.title}` : `Try again to download ${entry.resource.title}`} disabled={busy || Boolean(downloadBlockedReason)} reason={downloadBlockedReason} onClick={onAct}>
          {status === 'paused' ? <PlayIcon aria-hidden="true" className="size-4 shrink-0 fill-current" /> : <ArrowPathIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />}
          {status === 'paused' ? 'Resume' : 'Try again'}
        </ReasonedButton>,
      )
    } else if (!onDevice && status === 'available') {
      const needsNetwork = resourceActionNeedsNetwork(entry)
      const downloadBlockedReason = needsNetwork
        ? (offlineOnly ? OFFLINE_ONLY_REASON : !online ? OFFLINE_ADD_REASON : undefined)
        : undefined
      const size = formatBytes(entry.resource.estimatedDownloadBytes)
      const label = hasInstalledTierSibling
        ? (size ? `Switch · ${size}` : 'Switch')
        : addLabel(entry.resource, size)
      buttons.push(
        <ReasonedButton key="add" disabled={busy || Boolean(downloadBlockedReason)} reason={downloadBlockedReason} onClick={onAct} accessibleLabel={`${hasInstalledTierSibling ? 'Switch to' : 'Download'} ${entry.resource.title}${size ? `, ${size}` : ''}`}>
          <CloudArrowDownIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          {label}
        </ReasonedButton>,
      )
    } else if (onDevice && status === 'update-available') {
      const localOnly = isLocalOnlyUpdate(entry)
      const canActDirectly = Boolean(entry.state.updateComparison?.staged) || isCatalogVersionUpdate(entry)
      const blockedReason = !localOnly && offlineOnly
        ? OFFLINE_ONLY_REASON
        : !localOnly && !online
          ? OFFLINE_UPDATE_REASON
          : undefined
      buttons.push(
        <ReasonedButton
          key="update"
          tone="primary"
          accessibleLabel={`Update ${entry.resource.title}`}
          disabled={busy || Boolean(blockedReason)}
          reason={blockedReason}
          onClick={canActDirectly ? onAct : onInspect}
        >
          <ArrowPathIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          Update
        </ReasonedButton>,
      )
    } else if (!onDevice && status === 'update-available') {
      // The publisher now serves a newer version than the reviewed one: it is checked in the
      // panel before anything is downloaded.
      buttons.push(<Button key="review" size="compact" onClick={onInspect}>Review and download</Button>)
    }
  }

  if (buttons.length === 0) return null
  return <div className="flex flex-wrap items-center gap-2 sm:justify-end">{buttons}</div>
}

// "Greek (Perseus, ed. Allen) · Read", one line per edition a resource holds, the Read
// buttons in the same column as every other row's action.
function EditionReadList({ disabled, heading, items, onRead, resourceTitle }: {
  disabled: boolean
  heading: 'Books' | 'Editions'
  items: readonly LibraryEditionItem[]
  onRead: (item: LibraryEditionItem) => void
  resourceTitle: string
}) {
  return (
    <ul role="list" aria-label={`${heading} in ${resourceTitle}`} className="grid min-w-0 divide-y divide-study-ink/8 border-t panel-divider sm:col-span-2">
      {items.map((item) => (
        <li key={item.editionId} className="grid min-w-0 gap-2 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <p className="min-w-0 text-pretty text-style-body text-study-text">{item.label}</p>
          <div className="flex sm:justify-end">
            <Button tone="secondary" size="compact" disabled={disabled} aria-label={`Read ${item.label}`} onClick={() => onRead(item)} className="max-sm:flex-1">
              <BookOpenIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
              Read
            </Button>
          </div>
        </li>
      ))}
    </ul>
  )
}

function UseIcon({ kind }: { kind: 'read' | 'open' | 'lineage' | 'atlas' }) {
  const Icon = kind === 'read' ? BookOpenIcon : kind === 'atlas' ? MapIcon : UsersIcon
  return <Icon aria-hidden="true" className="size-4 shrink-0 fill-current" />
}

function LibraryBadgeView({ badge }: { badge: LibraryBadge }) {
  return <Badge tone={badge.tone}>{badge.label}</Badge>
}

// A button that, when it cannot be used, says why: as its tooltip and to assistive technology.
function ReasonedButton({ accessibleLabel, children, disabled = false, onClick, reason, tone = 'secondary' }: {
  accessibleLabel?: string
  children: ReactNode
  disabled?: boolean
  onClick: () => void
  reason?: string
  tone?: 'primary' | 'secondary' | 'ghost'
}) {
  const reasonId = useId()
  const explained = disabled && Boolean(reason)
  return (
    <>
      <Button
        tone={tone}
        size="compact"
        disabled={disabled}
        aria-label={accessibleLabel}
        aria-describedby={explained ? reasonId : undefined}
        title={explained ? reason : undefined}
        onClick={onClick}
        className="max-sm:flex-1"
      >
        {children}
      </Button>
      {explained ? <span id={reasonId} className="sr-only">{reason}</span> : null}
    </>
  )
}

// --- the panel --------------------------------------------------------------------------

interface LibraryPanelProperties {
  busy: boolean
  busyResource: string | null
  confirmingRemoval: boolean
  entry: ResourceEntry
  offlineOnly: boolean
  onAct: () => void
  onAskRemoval: () => void
  onCancelRemoval: () => void
  onCopyFromDownloads: () => void
  onExtractLocal?: () => void
  onReadEdition: (item: LibraryEditionItem) => void
  onRemove: () => void
  onSwitchTier: (target: ResourceEntry) => void
  onUse: () => void
  online: boolean
  // What removing it does, given the rest of this device (removalConsequenceIn).
  removalConsequence: string
  removing: boolean
  tierSiblings: readonly ResourceEntry[]
  worldHistoryMapInstalled: boolean
  worldHistoryMapSize: string | null
}

// What one book or map is: its summary, the shelf it sits on, the editions it holds when it
// holds several, where it comes from, its rights (always shown), its size, the one action,
// any update waiting, Technical details folded away, and Remove….
function LibraryPanel({ busy, busyResource, confirmingRemoval, entry, offlineOnly, onAct, onAskRemoval, onCancelRemoval, onCopyFromDownloads, onExtractLocal, onReadEdition, onRemove, onSwitchTier, onUse, online, removalConsequence, removing, tierSiblings, worldHistoryMapInstalled, worldHistoryMapSize }: LibraryPanelProperties) {
  const { resource, state } = entry
  const live = resource.delivery === 'live'
  const installed = state.activeVersion !== null && state.status !== 'indexing'
  const usable = live || installed
  const badge = rowBadge(entry, online, removing, offlineOnly)
  const unreachable = !offlineOnly && liveServiceUnreachable(entry, online)
  const use = libraryUse(resource)
  const isOhmOverlayMissingBase = resource.id === 'open-historical-map' && !worldHistoryMapInstalled
  const panelUseLabel = isOhmOverlayMissingBase ? 'Download base map & show' : use.label
  const recovery = fileRecovery(entry)
  const integrity = integrityEvidence(state)
  const storedBytes = integrity.size > 0 ? [...integrity.values()].reduce((sum, row) => sum + (row.bytes ?? 0), 0) : null
  const keepIt = useRef<HTMLButtonElement>(null)
  const updateWaiting = !live && state.status === 'update-available'
  const settling = SETTLING.includes(state.status) || state.updateComparison?.staging === true
  const needsNetwork = resourceActionNeedsNetwork(entry)
  const editionList = resourceEditionList(resource)
  const namesLabel = resourceNamesBadge(resource.names)
  // Each edition a book on this device holds has its own Read in the list.
  const readsByEdition = editionList !== null && installed && readableEditions(entry, 'device') !== null

  useEffect(() => {
    if (confirmingRemoval) keepIt.current?.focus()
  }, [confirmingRemoval])

  const sizeRow = live
    ? { label: 'Where', value: 'Online; needs a connection' }
    : installed
      ? {
          label: 'Size on this device',
          value: formatDownloadAndDiskSize(storedBytes ?? resource.estimatedDownloadBytes, resource.requiredDiskBytes) ?? 'Not measured yet',
        }
      : {
          label: hasLargerDiskSize(resource.estimatedDownloadBytes, resource.requiredDiskBytes)
            ? 'Size'
            : isLocalFileResource(entry) ? 'File size' : 'Download size',
          value: formatDownloadAndDiskSize(resource.estimatedDownloadBytes, resource.requiredDiskBytes) ?? 'Measured when the download starts',
        }

  let primary: ReactNode = null
  if (usable) {
    const liveBlockedReason = live ? (offlineOnly ? OFFLINE_ONLY_REASON : !online ? OFFLINE_MAP_REASON : undefined) : undefined
    primary = (
      <>
        {readsByEdition || unreachable ? null : (
          <ReasonedButton tone="primary" disabled={(live && (!online || offlineOnly)) || state.status === 'removing' || removing} reason={liveBlockedReason} onClick={onUse}>
            <UseIcon kind={use.kind} />
            {panelUseLabel}
          </ReasonedButton>
        )}
        {onExtractLocal && isLocalPack(resource) ? (
          <Button tone="secondary" size="compact" disabled={busy || removing} onClick={onExtractLocal}>
            <SparklesIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
            {resource.names && resource.names.status !== 'none' ? 'Update people and places' : 'Find people and places'}
          </Button>
        ) : null}
        {unreachable ? <Button size="compact" tone="secondary" disabled={busy} onClick={onAct}>Check again</Button> : null}
      </>
    )
  } else if (!recovery && !settling && !updateWaiting) {
    const label = state.status === 'downloading' || state.status === 'queued' ? 'Pause' : state.status === 'paused' ? 'Resume' : state.status === 'error' ? 'Try again' : addLabel(resource, formatBytes(resource.estimatedDownloadBytes))
    const pausing = state.status === 'downloading' || state.status === 'queued'
    const downloadBlockedReason = !pausing && needsNetwork
      ? (offlineOnly ? OFFLINE_ONLY_REASON : !online ? OFFLINE_ADD_REASON : undefined)
      : undefined
    primary = (
      <ReasonedButton tone="primary" disabled={busy || Boolean(downloadBlockedReason)} reason={downloadBlockedReason} onClick={onAct}>
        {label}
      </ReasonedButton>
    )
  }

  return (
    <section className="min-w-0">
      <header className="grid gap-2 border-b panel-divider px-4 py-3">
        <h2 className="text-pretty text-lg font-medium text-study-ink">{resource.title}</h2>
        {isLocalPack(resource) || isPublisherPack(resource) || resource.tierLabel || badge || resource.nonCommercial ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {isLocalPack(resource) ? <Badge tone="neutral">Local</Badge> : null}
            {isPublisherPack(resource) ? (
              <Badge tone="neutral">{resource.catalogSourceTitle || 'Publisher'}</Badge>
            ) : null}
            {resource.tierLabel ? <Badge tone="neutral">{resource.tierLabel}</Badge> : null}
            {badge ? <LibraryBadgeView badge={badge} /> : null}
            {resource.nonCommercial && !isLocalPack(resource) ? <Badge tone="neutral">Non-commercial</Badge> : null}
          </div>
        ) : null}
      </header>
      <div className="divide-y divide-study-ink/8">
        <div className="grid gap-4 p-4">
          <p className="text-pretty text-style-body text-study-text">{resource.summary}</p>
          {isOhmOverlayMissingBase ? (
            <p className="text-pretty text-style-meta text-study-muted">
              OpenHistoricalMap overlays online historical roads, rivers, and towns on top of the offline World history map{worldHistoryMapSize ? ` (${worldHistoryMapSize})` : ''}.
            </p>
          ) : null}
          <dl className="grid gap-3 text-style-body">
            <div>
              <dt className="font-medium text-study-text">Shelf</dt>
              <dd className="text-study-muted">{resource.work ? `${resource.category.label} · ${resource.work.title}` : resource.category.label}</dd>
            </div>
            {editionList ? (
              <div>
                <dt className="font-medium text-study-text">{editionList.heading}</dt>
                <dd>
                  {readsByEdition ? (
                    <ul role="list" className="mt-1 grid divide-y divide-study-ink/8">
                      {editionList.items.map((item) => (
                        <li key={item.editionId} className="flex min-w-0 items-center justify-between gap-3 py-1.5">
                          <span className="min-w-0 text-pretty text-study-muted">{item.label}</span>
                          <Button tone="secondary" size="compact" className="shrink-0" disabled={removing || state.status === 'removing'} aria-label={`Read ${item.label}`} onClick={() => onReadEdition(item)}>
                            <BookOpenIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                            Read
                          </Button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <ul role="list" className="grid gap-0.5 text-study-muted">
                      {editionList.items.map((item) => <li key={item.editionId}>{item.label}</li>)}
                    </ul>
                  )}
                </dd>
              </div>
            ) : null}
            {namesLabel && resource.names && resource.names.status !== 'none' ? (
              <div>
                <dt className="font-medium text-study-text">People and places</dt>
                <dd className="text-study-muted tabular-nums">
                  {namesLabel}
                  {resource.names.status === 'reviewed' ? ' · hand-reviewed' : ' · pre-indexed in text'}
                </dd>
              </div>
            ) : null}
            <div>
              <dt className="font-medium text-study-text">From</dt>
              <dd>
                {isLocalPack(resource) || !/^https?:\/\//i.test(resource.sourceUrl) ? (
                  <span className="text-study-muted">
                    {isLocalPack(resource) ? 'Personal local copy on this device' : resource.sourceName}
                  </span>
                ) : (
                  <SourcePreviewLink
                    href={resource.sourceUrl}
                    title={resource.sourceName}
                    description={resource.attribution || resource.summary}
                    ariaLabel={`Preview source: ${resource.sourceName}`}
                    className="rounded-sm text-study-text underline decoration-study-ink/20 underline-offset-4 hover:decoration-study-ink/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                  >
                    {resource.sourceName}
                  </SourcePreviewLink>
                )}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-study-text">{sizeRow.label}</dt>
              <dd className="text-study-muted tabular-nums">{sizeRow.value}</dd>
            </div>
          </dl>
          <ResourceProgress state={state} resourceTitle={resource.title} />
          {recovery ? <FileRecovery entry={entry} busy={busy} onCopyFromDownloads={onCopyFromDownloads} /> : null}
          {live && offlineOnly ? <p className="text-pretty text-style-meta text-study-muted">Offline-only mode is on. Turn it off in Settings to use online maps.</p> : null}
          {unreachable ? <p className="text-pretty text-style-body text-study-danger-text">{LIVE_UNREACHABLE_NOTE}</p> : null}
          {!recovery && !live && state.failure ? <p className={`text-pretty text-style-body ${failureTone(entry)}`}>{failureAction(entry)}</p> : null}
          {primary ? <div className="flex flex-wrap gap-2">{primary}</div> : null}
        </div>

        {updateWaiting ? (
          <InspectorSection heading={installed ? 'Update ready' : 'A newer version'}>
            <p className="text-pretty text-style-body text-study-text">
              {installed
                ? isLocalOnlyUpdate(entry)
                  ? 'A newer reviewed version is ready to install offline. What changed is under Verification & details; nothing changes here until you update.'
                  : `${resource.sourceName} has a newer version. What changed is under Verification & details; nothing changes here until you update.`
                : `${resource.sourceName} now offers a newer version than the one checked for this Library. Check it, then download it; what changed is under Verification & details.`}
            </p>
            <div className="flex flex-wrap gap-2">
              {(() => {
                const localOnly = isLocalOnlyUpdate(entry)
                const blockedReason = !localOnly && offlineOnly
                  ? OFFLINE_ONLY_REASON
                  : !localOnly && !online
                    ? (installed ? OFFLINE_UPDATE_REASON : OFFLINE_ADD_REASON)
                    : undefined
                return (
                  <ReasonedButton
                    disabled={busy || settling || Boolean(blockedReason)}
                    reason={blockedReason}
                    onClick={onAct}
                  >
                    <ArrowPathIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                    {updateStepLabel(entry)}
                  </ReasonedButton>
                )
              })()}
            </div>
          </InspectorSection>
        ) : null}

        {tierSiblings.length > 0 ? (
          <InspectorSection heading="Quality tier">
            <p className="text-pretty text-style-body text-study-muted">
              {installed
                ? `${resource.tierLabel ?? resource.title} is installed on this device. Switching downloads the other tier and replaces this copy once verified.`
                : tierSiblings.some(isOnDevice)
                  ? `${tierSiblings.find(isOnDevice)!.resource.tierLabel ?? tierSiblings.find(isOnDevice)!.resource.title} is currently installed on this device. Switching replaces it once ready.`
                  : resource.tierGroup === 'ohm-offline'
                    ? 'Choose either the full Default offline historical map (Tier 2) or the lighter Low dated country borders pack (Tier 1).'
                    : 'Choose either the sharp Default tier or the smaller Compact tier for offline terrain shading.'}
            </p>
            <div className="flex flex-wrap gap-2">
              {tierSiblings.map((sibling) => {
                const siblingInstalled = isOnDevice(sibling)
                const siblingBusy = busyResource === sibling.resource.id || ACTIVE_STATUSES.has(sibling.state.status)
                const siblingNeedsNetwork = resourceActionNeedsNetwork(sibling)
                const siblingBlocked = siblingNeedsNetwork
                  ? (offlineOnly ? OFFLINE_ONLY_REASON : !online ? OFFLINE_ADD_REASON : undefined)
                  : undefined
                const siblingSize = formatBytes(sibling.resource.estimatedDownloadBytes)
                const label = siblingInstalled
                  ? `${sibling.resource.tierLabel ?? sibling.resource.title} · Installed`
                  : siblingBusy
                    ? `Switching to ${sibling.resource.tierLabel ?? sibling.resource.title}…`
                    : `Switch to ${sibling.resource.tierLabel ?? sibling.resource.title}${siblingSize ? ` · ${siblingSize}` : ''}`
                return (
                  <ReasonedButton
                    key={sibling.resource.id}
                    tone="secondary"
                    disabled={siblingInstalled || siblingBusy || Boolean(siblingBlocked)}
                    reason={siblingBlocked}
                    onClick={() => onSwitchTier(sibling)}
                  >
                    {label}
                  </ReasonedButton>
                )
              })}
            </div>
          </InspectorSection>
        ) : null}

        <InspectorSection heading="Rights and attribution">
          {resource.nonCommercial ? (
            <p className="text-pretty text-style-body font-medium text-study-ink">Licensed for non-commercial use only.</p>
          ) : null}
          <p className="text-pretty text-style-body text-study-text">{resource.rights}</p>
          <p className="text-pretty text-style-body text-study-muted">{resource.attribution}</p>
        </InspectorSection>

        <Disclosure heading="Verification & details">
          <TechnicalDetails entry={entry} integrity={integrity} />
        </Disclosure>

        {!live && installed && (removing || state.status === 'removing') ? (
          <div className="grid gap-3 p-4">
            <p role="status" className="text-pretty text-style-body text-study-muted">Removing {resource.title}…</p>
          </div>
        ) : null}
        {!live && installed && !removing && state.status !== 'removing' ? (
          <div className="grid gap-3 p-4">
            {confirmingRemoval ? (
              <div role="group" aria-label={`Remove ${resource.title}`} className="grid gap-3 rounded-lg bg-study-warning/10 p-3 inset-ring inset-ring-study-warning/20">
                <p className="text-pretty text-style-body text-study-ink">{removalConsequence}</p>
                <div className="flex flex-wrap gap-2">
                  <Button size="compact" tone="primary" disabled={busy} onClick={onRemove}>
                    <TrashIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                    Remove
                  </Button>
                  <button
                    ref={keepIt}
                    type="button"
                    onClick={onCancelRemoval}
                    className="inline-flex min-h-11 items-center rounded-lg px-3 py-2 text-style-body font-medium text-study-text hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                  >
                    Keep it
                  </button>
                </div>
              </div>
            ) : (
              <Button tone="ghost" size="compact" className="justify-self-start" disabled={busy || settling} onClick={onAskRemoval}>
                <TrashIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                Remove…
              </Button>
            )}
          </div>
        ) : null}
      </div>
    </section>
  )
}

function isCatalogVersionUpdate(entry: ResourceEntry): boolean {
  if (entry.state.status !== 'update-available' || entry.state.activeVersion === null) return false
  const comparison = entry.state.updateComparison
  if (comparison?.staged || comparison?.changedAssets?.length) return false
  return entry.state.activeVersion !== entry.resource.publishedVersion
}

function isLocalOnlyUpdate(entry: ResourceEntry): boolean {
  if (entry.state.status !== 'update-available') return false
  const comparison = entry.state.updateComparison
  if (comparison?.staged) return true
  if (entry.state.activeVersion === null || comparison?.changedAssets?.length) return false
  const remoteAssets = comparison?.remoteAssets
  return Boolean(
    remoteAssets
    && remoteAssets.length > 0
    && remoteAssets.every((remote) => remote.ok && (remote.localFile === true || remote.reviewedCopy === true || remote.reusedInstalled === true)),
  )
}

// The next step of a reviewed update, as its button says it.
function updateStepLabel(entry: ResourceEntry): string {
  const comparison = entry.state.updateComparison
  if (comparison?.staging) return 'Checking the newer file'
  if (comparison?.staged) return entry.state.activeVersion ? 'Update' : 'Download'
  if (comparison?.changedAssets?.length && comparison.canStage) return 'Download and check the newer file'
  if (isCatalogVersionUpdate(entry)) return 'Update'
  if (comparison?.remoteAssets && !comparison.changedAssets?.length) return entry.state.activeVersion ? 'Update' : 'Download'
  return comparison?.changedAssets?.length ? 'Check the publisher again' : 'Check the publisher'
}

// Versions, dates, disk, contents, files with their checksums, what the resource adds, and any
// update under review: everything a careful reader may want, folded away by default inside
// "Verification & details".
function TechnicalDetails({ entry, integrity }: { entry: ResourceEntry; integrity: Map<string, { bytes: number | null; sha256: string }> }) {
  const { resource, state } = entry
  const live = resource.delivery === 'live'
  const comparison = state.updateComparison
  const failureDetailParts: string[] = []
  if (state.failure) {
    failureDetailParts.push(`${state.failure.code}: ${state.failure.message}`)
    const details = state.failure.details
    if (details && typeof details === 'object') {
      if (typeof details.host === 'string') failureDetailParts.push(`host=${details.host}`)
      if (Array.isArray(details.addresses) && details.addresses.length > 0) failureDetailParts.push(`addresses=${details.addresses.join(', ')}`)
      if (typeof details.location === 'string') failureDetailParts.push(`redirect=${details.location}`)
      if (typeof details.proxyHost === 'string') failureDetailParts.push(`proxy=${details.proxyHost}`)
    }
  }
  const versionRows = [
    ...buildVersionDetailRows(entry),
    ...(state.installedAt ? [{ label: 'Downloaded', value: formatDate(state.installedAt) }] : []),
    ...(live && state.updatedAt ? [{ label: 'Last checked', value: formatDate(state.updatedAt) }] : []),
    ...(state.failure ? [{ label: live ? 'Last check said' : 'Diagnostic detail', value: failureDetailParts.join(' · ') }] : []),
    ...(state.failure ? [{ label: 'Diagnostic log', value: 'logs/study.log inside your Study data folder' }] : []),
    ...(!live && comparison?.checkedAt ? [{ label: 'Publisher checked', value: formatDate(comparison.checkedAt) }] : []),
    ...(!live ? [{ label: 'Disk needed', value: formatBytes(resource.requiredDiskBytes) ?? 'Unknown' }] : []),
    { label: 'Contents', value: resource.scope },
  ]
  return (
    <div className="grid min-w-0 gap-5">
      <DetailGroup heading="Summary">
        <DetailRows rows={versionRows} />
      </DetailGroup>
      <DetailGroup heading={live ? 'Service' : 'Files'}>
        <ul role="list" className="grid gap-3 text-style-body">
          {resource.assets.map((asset) => {
            const acquired = integrity.get(asset.id)
            const check = asset.kind === 'service'
              ? asset.sourceUrl
              : acquired
                ? `Downloaded SHA-256 ${acquired.sha256}`
                : asset.sha256
                  ? `SHA-256 ${asset.sha256}`
                  : asset.md5
                    ? `MD5 ${asset.md5}`
                    : `Fixed revision ${asset.immutableRevision ?? 'of the source'}`
            return (
              <li key={asset.id} className="min-w-0">
                <p className="break-words font-medium text-study-text">{asset.name}</p>
                <p className="break-all font-mono text-style-meta text-study-muted">{check}</p>
                {acquired?.bytes ? <p className="text-study-muted">{`Checked size ${formatBytes(acquired.bytes)}`}</p> : null}
              </li>
            )
          })}
        </ul>
      </DetailGroup>
      {resource.names ? (
        <DetailGroup heading="People and places">
          <p className="text-style-body text-pretty text-study-text">
            {resource.names.status === 'none'
              ? 'No people and places yet. This book reads and searches as plain text.'
              : resource.names.status === 'reviewed'
                ? `${resource.names.people.toLocaleString('en-US')} people and ${resource.names.places.toLocaleString('en-US')} places are marked in the text, from a list that was checked by hand.`
                : `${foundNamesSummary(resource.names)} They come with the book, and were found automatically, so a few may be wrong.`}
          </p>
        </DetailGroup>
      ) : null}
      {resource.dependentCapabilities.length > 0 ? (
        <DetailGroup heading="What this adds">
          <ul role="list" className="grid gap-1 text-style-body text-study-text">
            {resource.dependentCapabilities.map((capability) => <li key={capability}>{capability}</li>)}
          </ul>
        </DetailGroup>
      ) : null}
      {!live && state.status === 'update-available' ? (
        <DetailGroup heading="Update review">
          <DetailRows rows={[
            { label: 'Version change', value: `${state.activeVersion ?? resource.reviewedVersion} to ${comparison?.staged?.sourceVersion ?? comparison?.publishedVersion ?? resource.publishedVersion}` },
            { label: 'Rights', value: resource.rights },
            { label: 'Contents', value: comparison?.staged?.scope ?? resource.scope },
            {
              label: 'Publisher files checked',
              value: comparison?.remoteAssets
                ? `${comparison.remoteAssets.filter((remote) => remote.ok).length} of ${resource.assets.length}`
                : 'Not yet. Check the publisher first.',
            },
          ]} />
          {(comparison?.changedAssets ?? []).map((changed) => (
            <div key={changed.assetId} className="grid gap-1">
              <p className="text-pretty text-style-body text-study-text">
                The publisher changed {changed.name ?? changed.assetId} after it was checked for this Library
                {changed.lastModified ? ` (their copy is dated ${formatDate(changed.lastModified)})` : ''}.
              </p>
              <p className="break-all font-mono text-style-meta text-study-muted">
                Checked {changed.pinnedBytes?.toLocaleString()} bytes → publisher now serves {changed.remoteBytes?.toLocaleString()} bytes
              </p>
              {changed.pinnedSha256 ? <p className="break-all font-mono text-style-meta text-study-muted">Checked SHA-256 {changed.pinnedSha256}</p> : null}
            </div>
          ))}
          {comparison?.staged ? (
            <div className="grid gap-1">
              <p className="text-pretty text-style-body text-study-text">
                The newer file is downloaded and passed its check ({comparison.staged.scope}). Taking it makes it the version on this device.
              </p>
              {comparison.staged.assets.map((stagedAsset) => (
                <p key={stagedAsset.assetId} className="break-all font-mono text-style-meta text-study-muted">
                  Downloaded {stagedAsset.bytes.toLocaleString()} bytes, SHA-256 {stagedAsset.sha256}
                </p>
              ))}
            </div>
          ) : null}
        </DetailGroup>
      ) : null}
    </div>
  )
}

// --- shared pieces ----------------------------------------------------------------------

function ResourceProgress({ resourceTitle, state }: { resourceTitle: string; state: ResourceState }) {
  const staging = state.updateComparison?.staging === true
  const indexing = !staging && state.status === 'indexing'
  if (!indexing && (!state.progress || (!staging && !['downloading', 'paused', 'verifying', 'activating', 'error'].includes(state.status)))) return null
  const percentage = indexing ? null : downloadPercentage(state)
  const label = staging
    ? 'Downloading the newer publisher file'
    : progressLabel(state.status, state.processingAction)
  const valueText = indexing
    ? label
    : percentage === null
      ? `${formatBytes(state.progress?.completedBytes ?? null) ?? 'Some'} downloaded`
      : `${percentage}% downloaded`
  return (
    <div
      className="grid gap-2 pt-2"
      role="progressbar"
      aria-label={indexing ? `${resourceTitle} indexing progress` : `${resourceTitle} download progress`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percentage ?? undefined}
      aria-valuetext={valueText}
    >
      <div className="flex items-center justify-between gap-4 text-style-body text-study-muted tabular-nums">
        <span>{label}</span>
        {indexing ? null : <span>{percentage === null ? formatBytes(state.progress?.completedBytes ?? null) : `${percentage}%`}</span>}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-study-ink/8">
        {indexing || percentage === null ? (
          <div className="h-full w-full rounded-full bg-study-accent/70 animate-pulse motion-reduce:animate-none" />
        ) : (
          <div className="h-full w-(--resource-progress) rounded-full bg-study-accent" style={{ '--resource-progress': `${percentage}%` } as CSSProperties} />
        )}
      </div>
    </div>
  )
}

interface ReviewedFileNeed {
  name: string
  bytes: number | null
  publisherPage: string
  url: string
}

function reviewedFilesStillNeeded(entry: ResourceEntry): ReviewedFileNeed[] {
  const details = entry.state.failure?.details ?? {}
  const listed = Array.isArray(details.remainingFiles) ? details.remainingFiles : []
  const fromDetails = listed.flatMap((row) => {
    if (!row || typeof row !== 'object') return []
    const record = row as Record<string, unknown>
    if (typeof record.name !== 'string' || record.name.length === 0) return []
    return [{
      name: record.name,
      bytes: typeof record.bytes === 'number' ? record.bytes : null,
      publisherPage: typeof record.publisherPage === 'string' ? record.publisherPage : '',
      url: typeof record.url === 'string' ? record.url : entry.resource.sourceUrl,
    }]
  })
  if (fromDetails.length > 0) return fromDetails
  const complete = new Set((entry.state.progress?.assets ?? []).filter((asset) => asset.complete).map((asset) => asset.assetId))
  return entry.resource.assets
    .filter((asset) => asset.kind === 'download' && !complete.has(asset.id))
    .map((asset) => ({
      name: asset.name,
      bytes: asset.bytes,
      publisherPage: asset.publisherPage ?? '',
      url: asset.sourceUrl,
    }))
}

// A publisher that only hands its files out by hand (a browser check, or a file the reader
// already has): the reviewed files are copied from Downloads.
function fileRecovery(entry: ResourceEntry) {
  return ['publisher-human-check', 'local-file-required'].includes(entry.state.failure?.code ?? '')
    ? reviewedFilesStillNeeded(entry)
    : null
}

function FileRecovery({ busy, entry, onCopyFromDownloads }: {
  busy: boolean
  entry: ResourceEntry
  onCopyFromDownloads: () => void
}) {
  const remaining = reviewedFilesStillNeeded(entry)
  const localFile = entry.state.failure?.code === 'local-file-required'
  const shownFiles = remaining.slice(0, 5)
  const extraCount = remaining.length - shownFiles.length
  return (
    <div className="grid gap-2.5 pt-2">
      <p className="text-pretty text-style-body text-study-danger-text">
        {localFile
          ? 'Put the exact reviewed file in Downloads, then choose Copy from Downloads.'
          : 'Download the needed files in your browser, save them to Downloads, then choose Copy from Downloads.'}
      </p>
      {shownFiles.length > 0 ? (
        <ul role="list" className="grid gap-1 text-style-meta text-study-muted">
          {shownFiles.map((file) => {
            const href = manualRecoveryHref(file)
            const size = file.bytes ? ` (${formatBytes(file.bytes)})` : ''
            return (
              <li key={file.name} className="min-w-0 break-words">
                {href ? (
                  <SourcePreviewLink
                    href={href}
                    title={file.name}
                    description={`Publisher file for ${entry.resource.title}. Save it to Downloads, then choose Copy from Downloads.`}
                    className="rounded-sm text-study-text underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                  >
                    {file.name}
                  </SourcePreviewLink>
                ) : (
                  <span className="text-study-text">{file.name}</span>
                )}
                {size}
              </li>
            )
          })}
          {extraCount > 0 ? <li>and {extraCount.toLocaleString('en-US')} more {extraCount === 1 ? 'file' : 'files'}</li> : null}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="compact" tone="primary" disabled={busy} onClick={onCopyFromDownloads}>
          <FolderIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          {busy ? 'Copying from Downloads…' : 'Copy from Downloads'}
        </Button>
      </div>
    </div>
  )
}

function integrityEvidence(state: ResourceState) {
  const rows = state.validation?.integrity
  const evidence = new Map<string, { bytes: number | null; sha256: string }>()
  if (!Array.isArray(rows)) return evidence

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const record = row as Record<string, unknown>
    if (typeof record.assetId !== 'string' || typeof record.sha256 !== 'string') continue
    evidence.set(record.assetId, {
      bytes: typeof record.bytes === 'number' ? record.bytes : null,
      sha256: record.sha256,
    })
  }
  return evidence
}

// Nothing here yet, everything already here, or nothing matching the filter: each says which,
// with its one way on.
function EmptyShelf({ filtered, filterLabel, onAddLocal, onClearFilters, onGetMore, tab, text }: {
  filtered: boolean
  filterLabel: string | null
  onAddLocal: () => void
  onClearFilters: () => void
  onGetMore: () => void
  tab: LibraryTab
  text: string
}) {
  let heading: string
  let detail: ReactNode
  let action: ReactNode = null
  if (filtered) {
    heading = 'Nothing matches this filter'
    detail = (
      <>
        {filterLabel ? <>Showing <span className="font-medium text-study-text">{filterLabel}</span>. </> : null}
        {text ? <>Filtered by <span className="font-medium text-study-text">&ldquo;{text}&rdquo;</span>.</> : null}
      </>
    )
    action = <Button tone="ghost" size="compact" className="mx-auto" onClick={onClearFilters}>Clear filter</Button>
  } else if (tab === 'device') {
    heading = 'No books or maps downloaded yet.'
    detail = 'Download books and historical maps from the catalog, or add a local book from this device to read and search offline.'
    action = (
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button tone="primary" size="compact" onClick={onGetMore}>Browse catalog</Button>
        <Button tone="secondary" size="compact" onClick={onAddLocal}>
          <DocumentPlusIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          Add local book or pack
        </Button>
      </div>
    )
  } else {
    heading = 'Everything is on this device'
    detail = 'Every book and map the Library offers is already here.'
  }
  return (
    <section className="grid min-h-80 place-items-center py-12 text-center">
      <div className="grid max-w-md gap-3">
        <ServerStackIcon aria-hidden="true" className="mx-auto size-8 fill-study-dim" />
        <h2 className="text-balance text-xl font-medium text-study-ink">{heading}</h2>
        <p className="text-pretty text-style-body text-study-muted">{detail}</p>
        {action}
      </div>
    </section>
  )
}

function statusWords(status: ResourceStatus) {
  if (status === 'installed') return 'ready'
  if (status === 'update-available') return 'waiting for its update check'
  return status.replaceAll('-', ' ')
}

function progressLabel(status: ResourceStatus, processingAction?: 'install' | 'remove') {
  if (status === 'verifying') return 'Checking the download'
  if (status === 'activating') return 'Finishing'
  if (status === 'indexing') return processingAction === 'remove' ? 'Updating offline index…' : 'Building offline index…'
  if (status === 'paused') return 'Paused — what is downloaded is kept'
  if (status === 'error') return 'Downloaded so far'
  return 'Downloading'
}

// A copy still on this device only missed an update check: it keeps working, so the note is
// quiet. Anything else stopped a download and reads as a problem to fix.
function updateCheckOnly(entry: ResourceEntry) {
  return entry.state.status === 'installed' && entry.state.activeVersion !== null
}

function failureTone(entry: ResourceEntry) {
  return updateCheckOnly(entry) ? 'text-study-muted' : 'text-study-danger-text'
}

function failureAction(entry: ResourceEntry) {
  return formatFailureMessage(entry, isLocalFileResource(entry))
}

function isLocalFileResource(entry: ResourceEntry) {
  const downloads = entry.resource.assets.filter((asset) => asset.kind === 'download')
  return downloads.length > 0 && downloads.every((asset) => asset.acquisition === 'local-file')
}

function resourceActionNeedsNetwork(entry: ResourceEntry) {
  if (entry.state.status === 'downloading' || entry.state.status === 'queued') return false
  if (fileRecovery(entry) || isLocalFileResource(entry)) return false
  return true
}

function transitionAnnouncement(entry: ResourceEntry, previous: ResourceStatus) {
  const { status } = entry.state
  const title = entry.resource.title
  if (status === 'installed') return previous === 'removing' ? null : `${title} is ready.`
  if (status === 'update-available') return entry.state.activeVersion ? `An update is ready for ${title}.` : `${title} has a newer version to check before downloading.`
  if (status === 'paused') return `${title} paused. What is downloaded is kept.`
  if (status === 'error') return `${title} did not finish. ${failureAction(entry)}`
  if (status === 'online') return `${title} is online.`
  if (status === 'unavailable') return `${title} can’t be reached right now.`
  if (previous === 'removing' && status === 'available') return `${title} removed.`
  return null
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

// --- modals: add local book or pack, catalog sources, publisher license review ------------

const BOOK_SHELF_OPTIONS = [
  { id: 'other-books', label: 'Other books' },
  { id: 'historical-novels', label: 'Historical novels' },
  { id: 'histories-and-chronicles', label: 'Histories and chronicles' },
  { id: 'classical', label: 'Classical' },
  { id: 'myths-and-sagas', label: 'Myths and sagas' },
  { id: 'travels-and-expeditions', label: 'Travels and expeditions' },
  { id: 'religions-and-scriptures', label: 'Religions and scriptures' },
] as const

const LANGUAGE_OPTIONS = [
  { code: 'eng', label: 'English' },
  { code: 'nob', label: 'Norwegian Bokmål' },
  { code: 'nno', label: 'Norwegian Nynorsk' },
  { code: 'fra', label: 'French' },
  { code: 'deu', label: 'German' },
  { code: 'spa', label: 'Spanish' },
  { code: 'ita', label: 'Italian' },
  { code: 'por', label: 'Portuguese' },
  { code: 'nld', label: 'Dutch' },
  { code: 'swe', label: 'Swedish' },
  { code: 'dan', label: 'Danish' },
  { code: 'isl', label: 'Icelandic' },
  { code: 'grc', label: 'Ancient Greek' },
  { code: 'lat', label: 'Latin' },
] as const

const IMPORT_ACCEPT_TYPES = '.epub,.txt,.md,.markdown,.html,.xhtml,.htm,.xml,.tei,.usfm,.sfm,.zip,.minnexpack'

function LibraryDialogShell({ children, heading, onClose, subtitle }: {
  children: ReactNode
  heading: string
  onClose: () => void
  subtitle?: string
}) {
  const headingId = useId()
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const dialog = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-study-ink/35 p-4 backdrop-blur-[1px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-[36rem] flex-col overflow-hidden rounded-2xl bg-study-overlay text-study-ink shadow-[0_1px_2px_rgb(42_33_24/.08)] ring-1 ring-study-ink/14"
      >
        <header className="flex items-start justify-between gap-3 border-b panel-divider px-5 py-4">
          <div className="grid min-w-0 gap-1">
            <h2 id={headingId} className="text-reading text-[1.35rem] leading-tight font-semibold text-study-ink">
              {heading}
            </h2>
            {subtitle ? (
              <p className="text-pretty text-style-meta text-study-muted">{subtitle}</p>
            ) : null}
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-study-muted hover:bg-study-ink/6 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
          >
            <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
          </button>
        </header>
        <div className="overflow-y-auto px-5 py-4">
          {children}
        </div>
      </div>
    </div>
  )
  return typeof document !== 'undefined' ? createPortal(dialog, document.body) : dialog
}

const FIELD_INPUT_CLASS = 'w-full rounded-lg bg-study-surface px-3 py-2 text-style-body text-study-ink inset-ring inset-ring-study-ink/14 placeholder:text-study-faint focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-study-accent'
const FIELD_LABEL_CLASS = 'text-style-meta font-medium text-study-muted'

function LocalBookImportModal({ onClose, onImported, onOpenInReading }: {
  onClose: () => void
  onImported: (result: LocalPackImportResult) => Promise<void>
  onOpenInReading: (result: LocalPackImportResult) => void
}) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<LocalPackPreview | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [showAllChapters, setShowAllChapters] = useState(false)
  const [imported, setImported] = useState<LocalPackImportResult | null>(null)

  const [title, setTitle] = useState('')
  const [author, setAuthor] = useState('')
  const [language, setLanguage] = useState('eng')
  const [category, setCategory] = useState('other-books')
  const [startYear, setStartYear] = useState('')
  const [endYear, setEndYear] = useState('')

  const loadPreviewForFile = async (file: File) => {
    setSelectedFile(file)
    setPreview(null)
    setImported(null)
    setError(null)
    setShowAllChapters(false)
    setPreviewing(true)
    try {
      const next = await previewLocalPack(file)
      setPreview(next)
      setTitle(next.title)
      setAuthor(next.author)
      setLanguage(next.language || 'eng')
      setCategory(next.category || 'other-books')
      setStartYear(next.setting ? String(next.setting.startYear) : '')
      setEndYear(next.setting ? String(next.setting.endYear) : '')
    } catch (err) {
      setError(sanitizeLibraryError(err instanceof Error ? err.message : String(err), 'Could not read that file.'))
      setSelectedFile(null)
    } finally {
      setPreviewing(false)
    }
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files?.[0]
    if (file) void loadPreviewForFile(file)
  }

  const resetPicker = () => {
    setSelectedFile(null)
    setPreview(null)
    setImported(null)
    setError(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!selectedFile || !preview || importing) return
    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setError('Enter a title before adding this book to your library.')
      return
    }

    let setting: { startYear: number; endYear: number } | null = null
    const startTrim = startYear.trim()
    const endTrim = endYear.trim()
    if (startTrim || endTrim) {
      const parsedStart = Number.parseInt(startTrim || endTrim, 10)
      const parsedEnd = Number.parseInt(endTrim || startTrim, 10)
      if (!Number.isInteger(parsedStart) || !Number.isInteger(parsedEnd) || parsedStart > parsedEnd) {
        setError('Enter whole numbers for the time span with start year on or before end year.')
        return
      }
      setting = { startYear: parsedStart, endYear: parsedEnd }
    }

    setImporting(true)
    setError(null)
    try {
      const metadata: LocalImportMetadata = {
        title: trimmedTitle,
        author: author.trim(),
        language: language.trim() || 'eng',
        category,
        worldId: 'earth',
        setting,
      }
      const result = await importLocalPack(selectedFile, metadata)
      await onImported(result)
      setImported(result)
    } catch (err) {
      setError(sanitizeLibraryError(err instanceof Error ? err.message : String(err), 'Could not add that book right now.'))
    } finally {
      setImporting(false)
    }
  }

  const languageHasDetected = LANGUAGE_OPTIONS.some((item) => item.code === language)
  const visibleChapters = preview
    ? (showAllChapters ? preview.chapters : preview.chapters.slice(0, 6))
    : []

  return (
    <LibraryDialogShell
      heading="Add local book or pack"
      subtitle="Keep personal books and local packs privately on this device."
      onClose={onClose}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={IMPORT_ACCEPT_TYPES}
        aria-label="Choose book or local pack file"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void loadPreviewForFile(file)
        }}
      />

      {imported ? (
        <div className="grid gap-5 py-2">
          <div className="flex items-start gap-3 rounded-xl bg-study-surface p-4 inset-ring inset-ring-study-ink/10">
            <CheckCircleIcon aria-hidden="true" className="mt-0.5 size-5 shrink-0 fill-study-success-text" />
            <div className="grid min-w-0 gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-style-section text-study-ink">{imported.pack.title}</p>
                <Badge tone="neutral">Local</Badge>
              </div>
              <p className="text-pretty text-style-body text-study-muted">
                Ready in your library ({imported.pack.scope}) and indexed for offline reading and search.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 border-t panel-divider pt-4">
            <Button tone="ghost" size="compact" onClick={resetPicker}>Add another</Button>
            <Button tone="secondary" size="compact" onClick={onClose}>Done</Button>
            <Button tone="primary" size="compact" onClick={() => onOpenInReading(imported)}>
              <BookOpenIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
              Open in Reading
            </Button>
          </div>
        </div>
      ) : !preview ? (
        <div className="grid gap-4">
          <div
            onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={mergeClassNames(
              'grid place-items-center gap-3 rounded-xl border border-dashed px-6 py-8 text-center transition-colors',
              dragging
                ? 'border-study-accent bg-study-accent-soft/50'
                : 'border-study-ink/20 bg-study-surface',
            )}
          >
            <ArrowUpTrayIcon aria-hidden="true" className="size-6 fill-study-muted" />
            <div className="grid gap-1">
              <p className="text-style-body font-medium text-study-ink">
                {previewing ? 'Reading file and metadata…' : 'Choose a book or local pack'}
              </p>
              <p className="max-w-sm text-pretty text-style-meta text-study-muted">
                Supports EPUB, plain text, Markdown, HTML, TEI XML, USFM, and .minnexpack archives.
              </p>
            </div>
            <Button
              tone="primary"
              size="compact"
              disabled={previewing}
              onClick={() => fileInputRef.current?.click()}
            >
              {previewing ? 'Reading file…' : 'Choose file'}
            </Button>
          </div>

          <div className="rounded-xl bg-study-elevated px-4 py-3 text-style-meta text-study-text inset-ring inset-ring-study-ink/8">
            <p className="text-pretty">
              Added books and packs stay private on this device under a personal-use license (<span className="font-mono">LicenseRef-User-Personal</span>) and are stored separately from shared downloadable packs.
            </p>
          </div>

          {error ? (
            <p role="alert" className="rounded-lg bg-study-danger/10 px-3.5 py-2.5 text-style-body text-study-danger-text inset-ring inset-ring-study-danger/20">
              {error}
            </p>
          ) : null}

          <div className="flex justify-end border-t panel-divider pt-3">
            <Button tone="ghost" size="compact" onClick={onClose}>Cancel</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={(event) => void handleSubmit(event)} className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-study-elevated px-4 py-3 inset-ring inset-ring-study-ink/8">
            <div className="grid min-w-0 gap-0.5">
              <p className="truncate text-style-body font-medium text-study-ink">{preview.filename}</p>
              <p className="text-style-meta tabular-nums text-study-muted">
                {preview.totals.chapters} {preview.totals.chapters === 1 ? 'chapter' : 'chapters'} · {preview.totals.units.toLocaleString('en-US')} paragraphs · {preview.totals.words.toLocaleString('en-US')} words
              </p>
            </div>
            <Button tone="ghost" size="compact" onClick={() => fileInputRef.current?.click()}>
              Change file
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 sm:col-span-2">
              <span className={FIELD_LABEL_CLASS}>Title</span>
              <input
                type="text"
                name="local-book-title"
                required
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className={FIELD_INPUT_CLASS}
              />
            </label>
            <label className="grid gap-1">
              <span className={FIELD_LABEL_CLASS}>Author</span>
              <input
                type="text"
                name="local-book-author"
                value={author}
                placeholder="Optional"
                onChange={(event) => setAuthor(event.target.value)}
                className={FIELD_INPUT_CLASS}
              />
            </label>
            <label className="grid gap-1">
              <span className={FIELD_LABEL_CLASS}>Language</span>
              <select
                name="local-book-language"
                value={language}
                onChange={(event) => setLanguage(event.target.value)}
                className={FIELD_INPUT_CLASS}
              >
                {!languageHasDetected ? (
                  <option value={language}>{preview.languageName || language}</option>
                ) : null}
                {LANGUAGE_OPTIONS.map((option) => (
                  <option key={option.code} value={option.code}>{option.label}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 sm:col-span-2">
              <span className={FIELD_LABEL_CLASS}>Shelf</span>
              <select
                name="local-book-category"
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                className={FIELD_INPUT_CLASS}
              >
                {BOOK_SHELF_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>{option.label}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              <span className={FIELD_LABEL_CLASS}>Start year (optional)</span>
              <input
                type="text"
                inputMode="numeric"
                name="local-book-start-year"
                value={startYear}
                onChange={(event) => setStartYear(event.target.value)}
                placeholder="e.g. 1625 or -431"
                className={FIELD_INPUT_CLASS}
              />
            </label>
            <label className="grid gap-1">
              <span className={FIELD_LABEL_CLASS}>End year (optional)</span>
              <input
                type="text"
                inputMode="numeric"
                name="local-book-end-year"
                value={endYear}
                onChange={(event) => setEndYear(event.target.value)}
                placeholder="e.g. 1628"
                className={FIELD_INPUT_CLASS}
              />
            </label>
          </div>

          <div className="overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
            <Disclosure heading="Detected chapters" count={preview.chapters.length} defaultOpen>
              <ul role="list" className="divide-y divide-study-ink/8">
                {visibleChapters.map((chapter) => (
                  <li key={chapter.slug} className="flex items-baseline justify-between gap-3 py-1.5 text-style-body">
                    <span className="min-w-0 truncate text-study-ink">{chapter.title}</span>
                    <span className="shrink-0 text-style-meta tabular-nums text-study-muted">
                      {chapter.unitsCount} {chapter.unitsCount === 1 ? 'paragraph' : 'paragraphs'}
                    </span>
                  </li>
                ))}
              </ul>
              {preview.chapters.length > 6 ? (
                <Button
                  tone="ghost"
                  size="compact"
                  className="justify-self-start"
                  onClick={() => setShowAllChapters((current) => !current)}
                >
                  {showAllChapters ? 'Show fewer' : `Show all ${preview.chapters.length} chapters`}
                </Button>
              ) : null}
            </Disclosure>
          </div>

          {preview.hasNames && preview.namesCounts ? (
            <p className="text-style-meta text-study-text">
              Includes pre-indexed names: {preview.namesCounts.people} people and {preview.namesCounts.places} places.
            </p>
          ) : null}

          {preview.warnings.length > 0 ? (
            <ul role="list" className="grid gap-1 text-style-meta text-study-muted">
              {preview.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          ) : null}

          <div className="flex items-start gap-2.5 rounded-xl bg-study-elevated px-3.5 py-3 text-style-meta text-study-text inset-ring inset-ring-study-ink/8">
            <ShieldCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 fill-study-muted" />
            <p className="text-pretty">
              Personal local copy (<span className="font-mono">LicenseRef-User-Personal</span>). Stored privately in your Study data folder on this device, outside the shared pack store, and never shared or publicly exported.
            </p>
          </div>

          {error ? (
            <p role="alert" className="rounded-lg bg-study-danger/10 px-3.5 py-2.5 text-style-body text-study-danger-text inset-ring inset-ring-study-danger/20">
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t panel-divider pt-3">
            <Button tone="ghost" size="compact" disabled={importing} onClick={onClose}>Cancel</Button>
            <Button type="submit" tone="primary" size="compact" disabled={importing}>
              {importing ? 'Adding to library…' : 'Add to library'}
            </Button>
          </div>
        </form>
      )}
    </LibraryDialogShell>
  )
}

function CatalogSourcesModal({ offlineOnly, onClose, onSourcesChanged, online, sources }: {
  offlineOnly: boolean
  onClose: () => void
  onSourcesChanged: (sources: readonly CatalogSourceSummary[]) => Promise<void>
  online: boolean
  sources: readonly CatalogSourceSummary[]
}) {
  const [urlInput, setUrlInput] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const networkBlocked = offlineOnly || !online

  const handleAdd = async (event: FormEvent) => {
    event.preventDefault()
    const trimmed = urlInput.trim()
    if (!trimmed || adding) return
    setAdding(true)
    setError(null)
    try {
      const result = await addCatalogSource(trimmed)
      setUrlInput('')
      await onSourcesChanged(result.sources)
      showToast({ message: `Added ${result.source.title}` })
    } catch (err) {
      setError(sanitizeLibraryError(err instanceof Error ? err.message : String(err), 'Could not add that catalog source.'))
    } finally {
      setAdding(false)
    }
  }

  const handleRefresh = async (source: CatalogSourceSummary) => {
    setBusyId(source.id)
    setError(null)
    try {
      const result = await refreshCatalogSource(source.id)
      await onSourcesChanged(result.sources)
      showToast({ message: `Refreshed ${source.title}` })
    } catch (err) {
      setError(sanitizeLibraryError(err instanceof Error ? err.message : String(err), `Could not refresh ${source.title}.`))
    } finally {
      setBusyId(null)
    }
  }

  const handleRemove = async (source: CatalogSourceSummary) => {
    setBusyId(source.id)
    setError(null)
    try {
      const result = await removeCatalogSource(source.id)
      await onSourcesChanged(result.sources)
      showToast({ message: `Removed ${source.title}` })
    } catch (err) {
      setError(sanitizeLibraryError(err instanceof Error ? err.message : String(err), `Could not remove ${source.title}.`))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <LibraryDialogShell
      heading="Catalog sources"
      subtitle="Add verified HTTPS publisher catalogs alongside the built-in official library."
      onClose={onClose}
    >
      <div className="grid gap-5">
        <ul role="list" className="divide-y divide-study-ink/8 rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
          {sources.map((source) => (
            <li key={source.id} className="grid gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
              <div className="grid min-w-0 gap-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-style-body font-medium text-study-ink">{source.title}</p>
                  <Badge tone="neutral">{source.builtIn ? 'Official' : 'Publisher'}</Badge>
                </div>
                <p className="text-style-meta tabular-nums text-study-muted">
                  {source.resourceCount.toLocaleString('en-US')} {source.resourceCount === 1 ? 'item' : 'items'}
                  {source.refreshedAt ? ` · Updated ${formatDate(source.refreshedAt)}` : ''}
                </p>
                {source.url ? (
                  <p className="truncate font-mono text-style-meta text-study-muted">{source.url}</p>
                ) : null}
                {source.lastError ? (
                  <p className="text-pretty text-style-meta text-study-danger-text">{source.lastError}</p>
                ) : null}
              </div>
              {!source.builtIn ? (
                <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                  <Button
                    tone="secondary"
                    size="compact"
                    disabled={busyId === source.id || networkBlocked}
                    onClick={() => void handleRefresh(source)}
                  >
                    <ArrowPathIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                    Refresh
                  </Button>
                  <Button
                    tone="ghost"
                    size="compact"
                    disabled={busyId === source.id}
                    onClick={() => void handleRemove(source)}
                  >
                    <TrashIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                    Remove
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>

        <form onSubmit={(event) => void handleAdd(event)} className="grid gap-2.5">
          <label className="grid gap-1">
            <span className={FIELD_LABEL_CLASS}>Add publisher catalog URL (minnex.catalog/1)</span>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="url"
                name="catalog-source-url"
                value={urlInput}
                onChange={(event) => setUrlInput(event.target.value)}
                placeholder="https://publisher.example.org/catalog.json"
                disabled={adding || networkBlocked}
                className={mergeClassNames(FIELD_INPUT_CLASS, 'flex-1')}
              />
              <Button type="submit" tone="primary" size="compact" disabled={adding || networkBlocked || urlInput.trim().length === 0}>
                {adding ? 'Adding…' : 'Add source'}
              </Button>
            </div>
          </label>
          {networkBlocked ? (
            <p className="text-style-meta text-study-muted">
              {offlineOnly ? 'Offline-only mode is on. Turn it off in Settings to add or refresh catalog sources.' : 'Connect to the internet to add or refresh catalog sources.'}
            </p>
          ) : (
            <p className="text-pretty text-style-meta text-study-muted">
              External feeds must use HTTPS with pinned SHA-256 checksums. Built-in official resources can never be replaced.
            </p>
          )}
        </form>

        {error ? (
          <p role="alert" className="rounded-lg bg-study-danger/10 px-3.5 py-2.5 text-style-body text-study-danger-text inset-ring inset-ring-study-danger/20">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end border-t panel-divider pt-3">
          <Button tone="ghost" size="compact" onClick={onClose}>Close</Button>
        </div>
      </div>
    </LibraryDialogShell>
  )
}

function LicenseAcceptanceModal({ busy, entry, onAccept, onCancel }: {
  busy: boolean
  entry: ResourceEntry
  onAccept: () => void
  onCancel: () => void
}) {
  const { resource } = entry
  const license = resource.license
  return (
    <LibraryDialogShell
      heading={`Review license for ${resource.title}`}
      subtitle={`${resource.sourceName} requires accepting these license terms before downloading.`}
      onClose={onCancel}
    >
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {license?.spdx ? <Badge tone="neutral">{license.spdx}</Badge> : null}
          {license?.commercial === 'restricted' ? <Badge tone="warning">Non-commercial / restricted</Badge> : null}
        </div>
        {license?.limits && license.limits.length > 0 ? (
          <ul role="list" className="grid gap-1 rounded-xl bg-study-elevated px-4 py-3 text-style-meta text-study-text inset-ring inset-ring-study-ink/8">
            {license.limits.map((limit) => <li key={limit}>{limit}</li>)}
          </ul>
        ) : null}
        <div className="max-h-56 overflow-y-auto rounded-xl bg-study-surface p-4 text-style-body text-study-text inset-ring inset-ring-study-ink/10">
          <p className="whitespace-pre-wrap text-pretty">
            {license?.text || resource.rights}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t panel-divider pt-3">
          <Button tone="ghost" size="compact" disabled={busy} onClick={onCancel}>Cancel</Button>
          <Button tone="primary" size="compact" disabled={busy} onClick={onAccept}>
            {busy ? 'Starting download…' : 'Accept & download'}
          </Button>
        </div>
      </div>
    </LibraryDialogShell>
  )
}

function extractionPhaseLabel(phase: string): string {
  switch (phase) {
    case 'reading':
      return 'Reading chapters for people and places…'
    case 'linking':
      return 'Matching places to the map…'
    case 'relations':
      return 'Connecting journeys…'
    case 'verifying':
      return 'Checking extracted names…'
    case 'saving':
      return 'Saving to your local library…'
    case 'paused':
      return 'Paused — progress is saved on this device'
    default:
      return 'Preparing local extraction…'
  }
}

function LocalExtractionModal({ entry, onClose, onCompleted, onOpenInReading, onOpenOnAtlas }: {
  entry: ResourceEntry
  onClose: () => void
  onCompleted: (job: LocalExtractionJob) => Promise<void>
  onOpenInReading: (job: LocalExtractionJob) => void
  onOpenOnAtlas: (job: LocalExtractionJob) => void
}) {
  const packId = entry.resource.id
  const modelFieldId = useId()
  const [initialHasNames] = useState(() => Boolean(entry.resource.names && entry.resource.names.status !== 'none'))
  const [discovering, setDiscovering] = useState(true)
  const [backends, setBackends] = useState<readonly LocalLlmBackendInfo[]>([])
  const [selectedBackendId, setSelectedBackendId] = useState('')
  const [selectedModel, setSelectedModel] = useState('')
  const [customUrl, setCustomUrl] = useState('')
  const [customModel, setCustomModel] = useState('')
  const [useCustomServer, setUseCustomServer] = useState(false)
  const [job, setJob] = useState<LocalExtractionJob | null>(null)
  const [sessionCompleted, setSessionCompleted] = useState(false)
  const [starting, setStarting] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const notifiedCompleted = useRef(false)

  const refreshBackendsAndStatus = useCallback(async (probeUrl?: string) => {
    setDiscovering(true)
    setError(null)
    try {
      const [discovery, currentJob] = await Promise.all([
        listLocalLlmBackends(probeUrl),
        getLocalPackExtractionStatus(packId),
      ])
      setBackends(discovery.backends)
      setJob(currentJob)
      const preferred = discovery.recommended ?? discovery.backends[0] ?? null
      if (preferred) {
        setSelectedBackendId(preferred.id)
        setSelectedModel(preferred.defaultModel ?? preferred.models[0]?.id ?? '')
        if (!probeUrl) setUseCustomServer(false)
      } else if (!probeUrl) {
        setUseCustomServer(true)
      }
    } catch (err) {
      setError(sanitizeLibraryError(err instanceof Error ? err.message : String(err), 'Could not check local AI models right now.'))
    } finally {
      setDiscovering(false)
    }
  }, [packId])

  useEffect(() => {
    notifiedCompleted.current = false
    void refreshBackendsAndStatus()
  }, [refreshBackendsAndStatus])

  const selectedBackend = useMemo(
    () => backends.find((candidate) => candidate.id === selectedBackendId) ?? backends[0] ?? null,
    [backends, selectedBackendId],
  )

  useEffect(() => {
    if (!selectedBackend) return
    const valid = selectedBackend.models.some((item) => item.id === selectedModel)
    if (!valid) {
      setSelectedModel(selectedBackend.defaultModel ?? selectedBackend.models[0]?.id ?? '')
    }
  }, [selectedBackend, selectedModel])

  useEffect(() => {
    if (job?.status !== 'running') return
    let cancelled = false
    const timer = window.setInterval(() => {
      void getLocalPackExtractionStatus(packId)
        .then(async (nextJob) => {
          if (cancelled) return
          setJob(nextJob)
          if (nextJob.status === 'completed' && !notifiedCompleted.current) {
            notifiedCompleted.current = true
            setSessionCompleted(true)
            await onCompleted(nextJob)
          }
        })
        .catch(() => undefined)
    }, 600)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [job?.status, onCompleted, packId])

  const handleStart = async (resume = true) => {
    if (starting) return
    setStarting(true)
    setError(null)
    setSessionCompleted(false)
    notifiedCompleted.current = false
    try {
      const payload = useCustomServer
        ? { url: customUrl.trim(), model: customModel.trim() || undefined, resume }
        : {
            backendId: selectedBackend?.id,
            model: selectedModel.trim() || undefined,
            resume,
          }
      const nextJob = await startLocalPackExtraction(packId, payload)
      setJob(nextJob)
      if (nextJob.status === 'completed' && !notifiedCompleted.current) {
        notifiedCompleted.current = true
        setSessionCompleted(true)
        await onCompleted(nextJob)
      }
    } catch (err) {
      setError(sanitizeLibraryError(err instanceof Error ? err.message : String(err), 'Could not start local extraction.'))
    } finally {
      setStarting(false)
    }
  }

  const handleCancel = async (pause: boolean) => {
    if (stopping) return
    setStopping(true)
    setError(null)
    try {
      const nextJob = await cancelLocalPackExtraction(packId, { pause })
      setJob(nextJob)
    } catch (err) {
      setError(sanitizeLibraryError(err instanceof Error ? err.message : String(err), 'Could not stop extraction.'))
    } finally {
      setStopping(false)
    }
  }

  const isRunning = job?.status === 'running'
  const isPaused = job?.status === 'paused'
  const isCompleted = sessionCompleted && job?.status === 'completed'
  const percentage = job && job.totalPassages > 0
    ? Math.min(100, Math.round((job.completedPassages / job.totalPassages) * 100))
    : 0
  const canSubmit = useCustomServer
    ? customUrl.trim().length > 0
    : Boolean(selectedBackend && (selectedModel.trim().length > 0 || selectedBackend.defaultModel))

  return (
    <LibraryDialogShell
      heading={initialHasNames ? 'Update people and places' : 'Find people and places'}
      subtitle={`${entry.resource.title} — runs privately on your local AI model and keeps book text on this device.`}
      onClose={onClose}
    >
      <div className="grid gap-4">
        {isCompleted && job ? (
          <div className="grid gap-4 py-1">
            <div className="flex items-start gap-3 rounded-xl bg-study-surface p-4 inset-ring inset-ring-study-ink/10">
              <CheckCircleIcon aria-hidden="true" className="mt-0.5 size-5 shrink-0 fill-study-success-text" />
              <div className="grid min-w-0 gap-1">
                <p className="text-style-section text-study-ink">People and places are ready</p>
                <p className="text-pretty text-style-body text-study-text tabular-nums">
                  Found {job.foundPeople.toLocaleString('en-US')} {job.foundPeople === 1 ? 'person' : 'people'},{' '}
                  {job.foundPlaces.toLocaleString('en-US')} {job.foundPlaces === 1 ? 'place' : 'places'}
                  {job.foundRelations > 0 ? `, and ${job.foundRelations.toLocaleString('en-US')} journey ${job.foundRelations === 1 ? 'link' : 'links'}` : ''}.
                </p>
                <p className="text-pretty text-style-meta text-study-muted">
                  Highlights in Reading, People and places, and Atlas places are live now with no restart needed.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t panel-divider pt-3">
              <Button tone="ghost" size="compact" onClick={onClose}>Done</Button>
              <Button tone="secondary" size="compact" onClick={() => onOpenOnAtlas(job)}>
                <MapIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                View on Atlas
              </Button>
              <Button tone="primary" size="compact" onClick={() => onOpenInReading(job)}>
                <BookOpenIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                Open in Reading
              </Button>
            </div>
          </div>
        ) : isRunning || isPaused ? (
          <div className="grid gap-4 py-1">
            <div className="grid gap-3 rounded-xl bg-study-surface p-4 inset-ring inset-ring-study-ink/10">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-style-body font-medium text-study-ink">{extractionPhaseLabel(job.phase)}</p>
                <span className="text-style-meta tabular-nums text-study-muted">
                  {job.totalPassages > 0 ? `${job.completedPassages} of ${job.totalPassages} passages (${percentage}%)` : 'Starting…'}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-study-ink/10">
                <progress
                  aria-label={`People and places extraction for ${entry.resource.title}`}
                  max={100}
                  value={job.totalPassages > 0 ? Math.max(4, percentage) : undefined}
                  className="sr-only"
                />
                <div
                  aria-hidden="true"
                  className={mergeClassNames(
                    'h-full rounded-full bg-study-accent transition-all duration-200',
                    job.totalPassages === 0 && 'w-full animate-pulse motion-reduce:animate-none',
                  )}
                  style={job.totalPassages > 0 ? { width: `${Math.max(4, percentage)}%` } : undefined}
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-style-meta tabular-nums text-study-muted">
                <span>{job.foundPeople} {job.foundPeople === 1 ? 'person' : 'people'}</span>
                <span>{job.foundPlaces} {job.foundPlaces === 1 ? 'place' : 'places'}</span>
                <span>{job.foundRelations} {job.foundRelations === 1 ? 'relation' : 'relations'}</span>
                {isRunning && job.etaSeconds !== null && job.etaSeconds > 0 ? (
                  <span>About {job.etaSeconds}s left</span>
                ) : null}
              </div>
              {job.backendLabel && job.model ? (
                <p className="text-style-meta text-study-muted">
                  Using {job.backendLabel} ({job.model})
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t panel-divider pt-3">
              {isRunning ? (
                <>
                  <Button tone="secondary" size="compact" disabled={stopping} onClick={() => void handleCancel(true)}>
                    <PauseIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                    Pause
                  </Button>
                  <Button tone="ghost" size="compact" disabled={stopping} onClick={() => void handleCancel(false)}>
                    <StopIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                    Stop
                  </Button>
                </>
              ) : (
                <>
                  <Button tone="ghost" size="compact" disabled={stopping} onClick={() => void handleCancel(false)}>
                    <StopIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                    Stop
                  </Button>
                  <Button tone="primary" size="compact" disabled={starting} onClick={() => void handleStart(true)}>
                    <PlayIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                    {starting ? 'Resuming…' : 'Resume'}
                  </Button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="grid gap-4">
            {discovering ? (
              <output className="block rounded-xl bg-study-surface px-4 py-6 text-center text-style-body text-study-muted inset-ring inset-ring-study-ink/10">
                Looking for local AI models on this device…
              </output>
            ) : backends.length > 0 && !useCustomServer ? (
              <div className="grid gap-3 rounded-xl bg-study-surface p-4 inset-ring inset-ring-study-ink/10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <SparklesIcon aria-hidden="true" className="size-4 shrink-0 fill-study-accent" />
                    <p className="text-style-body font-medium text-study-ink">Local AI model ready</p>
                  </div>
                  <Button tone="ghost" size="compact" onClick={() => void refreshBackendsAndStatus()}>
                    <ArrowPathIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                    Refresh
                  </Button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1">
                    <span className={FIELD_LABEL_CLASS}>Runtime</span>
                    <select
                      name="local-llm-backend"
                      value={selectedBackend?.id ?? ''}
                      onChange={(event) => setSelectedBackendId(event.target.value)}
                      className={FIELD_INPUT_CLASS}
                    >
                      {backends.map((backend) => (
                        <option key={backend.id} value={backend.id}>{backend.label}</option>
                      ))}
                    </select>
                  </label>
                  <div className="grid gap-1">
                    <label htmlFor={modelFieldId} className={FIELD_LABEL_CLASS}>Model</label>
                    {selectedBackend && selectedBackend.models.length > 0 ? (
                      <select
                        id={modelFieldId}
                        name="local-llm-model"
                        value={selectedModel}
                        onChange={(event) => setSelectedModel(event.target.value)}
                        className={FIELD_INPUT_CLASS}
                      >
                        {selectedBackend.models.map((item) => (
                          <option key={item.id} value={item.id}>{item.label}</option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={modelFieldId}
                        type="text"
                        name="local-llm-model"
                        value={selectedModel}
                        onChange={(event) => setSelectedModel(event.target.value)}
                        placeholder="Model identifier"
                        className={FIELD_INPUT_CLASS}
                      />
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setUseCustomServer(true)}
                  className="justify-self-start rounded-sm text-style-meta text-study-muted underline decoration-study-ink/25 underline-offset-4 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                >
                  Use a different local server URL
                </button>
              </div>
            ) : (
              <div className="grid gap-3 rounded-xl bg-study-surface p-4 inset-ring inset-ring-study-ink/10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-style-body font-medium text-study-ink">
                    {backends.length === 0 ? 'No local AI model detected yet' : 'Custom local AI server'}
                  </p>
                  <div className="flex items-center gap-1.5">
                    {backends.length > 0 ? (
                      <Button tone="ghost" size="compact" onClick={() => setUseCustomServer(false)}>
                        Use detected model
                      </Button>
                    ) : null}
                    <Button tone="ghost" size="compact" onClick={() => void refreshBackendsAndStatus()}>
                      <ArrowPathIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                      Refresh
                    </Button>
                  </div>
                </div>
                {backends.length === 0 ? (
                  <p className="text-pretty text-style-body text-study-muted">
                    Start Minnex Node, Ollama, LM Studio, or Tensorfold on this computer, then choose Refresh — or enter a local OpenAI-compatible server URL below.
                  </p>
                ) : null}
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 sm:col-span-2">
                    <span className={FIELD_LABEL_CLASS}>Local server URL</span>
                    <input
                      type="url"
                      name="custom-llm-url"
                      value={customUrl}
                      onChange={(event) => setCustomUrl(event.target.value)}
                      placeholder="http://127.0.0.1:11434/v1"
                      className={FIELD_INPUT_CLASS}
                    />
                  </label>
                  <label className="grid gap-1 sm:col-span-2">
                    <span className={FIELD_LABEL_CLASS}>Model name (optional if server lists models)</span>
                    <input
                      type="text"
                      name="custom-llm-model"
                      value={customModel}
                      onChange={(event) => setCustomModel(event.target.value)}
                      placeholder="e.g. llama3.2 or gemma3"
                      className={FIELD_INPUT_CLASS}
                    />
                  </label>
                </div>
              </div>
            )}

            <div className="flex items-start gap-2.5 rounded-xl bg-study-elevated px-3.5 py-3 text-style-meta text-study-text inset-ring inset-ring-study-ink/8">
              <ShieldCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 fill-study-muted" />
              <p className="text-pretty">
                Only entity names, map links, and journey connections are saved into your local book pack. Nothing leaves your local network.
              </p>
            </div>

            {job?.status === 'error' && job.error ? (
              <p role="alert" className="rounded-lg bg-study-danger/10 px-3.5 py-2.5 text-style-body text-study-danger-text inset-ring inset-ring-study-danger/20">
                {sanitizeLibraryError(job.error, 'Extraction could not finish. Check that your local AI server is running and try again.')}
              </p>
            ) : null}

            {error ? (
              <p role="alert" className="rounded-lg bg-study-danger/10 px-3.5 py-2.5 text-style-body text-study-danger-text inset-ring inset-ring-study-danger/20">
                {error}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-2 border-t panel-divider pt-3">
              <Button tone="ghost" size="compact" disabled={starting} onClick={onClose}>Cancel</Button>
              {job?.canResume ? (
                <Button tone="secondary" size="compact" disabled={starting || !canSubmit} onClick={() => void handleStart(false)}>
                  Start over
                </Button>
              ) : null}
              <Button tone="primary" size="compact" disabled={discovering || starting || !canSubmit} onClick={() => void handleStart(true)}>
                <SparklesIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                {starting ? 'Starting…' : job?.canResume ? 'Resume locally' : 'Extract locally'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </LibraryDialogShell>
  )
}
