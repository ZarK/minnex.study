import { CheckIcon, ChevronDownIcon, ExclamationTriangleIcon, FolderIcon } from '@heroicons/react/16/solid'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import { MinnexAppSwitcher } from '../components/layout/MinnexAppSwitcher'
import { showToast } from '../components/layout/toast-channel'
import { mergeClassNames } from '../components/merge-class-names'
import { Badge, Button, Toggle } from '../components/primitives'
import { fetchAppUpdateStatus, saveAppUpdateSettings } from '../resources/app-updates-api'
import type { useResourceLibrary } from '../resources/resource-api'
import {
  SETTLEMENT_ART_RESOURCE_ID,
  STARTER_COLLECTIONS,
  STARTER_LICENSE_SUMMARY,
  TERRAIN_RELIEF_TIER_IDS,
  applyStarterAtlasOptions,
  fetchStorageInfo,
  formatStorageBytes,
  orderStarterQueue,
  pickDesktopFolder,
  savePreferences,
  saveStorageLocations,
  summarizeStarterCollection,
  writeSetupCompletedFastPath,
  type StarterAtlasScope,
  type StarterCollectionId,
  type StarterTerrainOption,
  type StorageInfo,
} from '../resources/settings-api'
import type { AppRoute } from './app-routes'
import type { WorkspaceProperties } from './workspace-contract'

export interface FirstRunSetupWorkspaceProperties extends WorkspaceProperties {
  library: ReturnType<typeof useResourceLibrary>
  onComplete: (destination: AppRoute, queuedResourceIds: readonly string[]) => void
}

export function FirstRunSetupWorkspace({ library, onComplete }: FirstRunSetupWorkspaceProperties) {
  const [selected, setSelected] = useState<StarterCollectionId>('reader-and-atlas')
  const [atlasScope, setAtlasScope] = useState<StarterAtlasScope>('full')
  const [terrainTier, setTerrainTier] = useState<StarterTerrainOption>('default')
  const [includeSettlementArt, setIncludeSettlementArt] = useState(true)
  const [customizeOpen, setCustomizeOpen] = useState(false)
  const [storage, setStorage] = useState<StorageInfo | null>(null)
  const [storageLoading, setStorageLoading] = useState(true)
  const [storageError, setStorageError] = useState<string | null>(null)
  const [dataDirDraft, setDataDirDraft] = useState('')
  const [packsDirDraft, setPacksDirDraft] = useState('')
  const [savingFolders, setSavingFolders] = useState(false)
  const [folderStatus, setFolderStatus] = useState<string | null>(null)
  const [autoAppUpdates, setAutoAppUpdates] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const optionButtons = useRef<Partial<Record<StarterCollectionId, HTMLButtonElement | null>>>({})
  const hasDesktopPicker =
    typeof window !== 'undefined'
    && typeof (window as unknown as { minnexDesktop?: { pickFolder?: unknown } }).minnexDesktop?.pickFolder === 'function'

  useEffect(() => {
    const controller = new AbortController()
    fetchStorageInfo({ signal: controller.signal })
      .then((info) => {
        setStorage(info)
        setDataDirDraft(info.dataDir)
        setPacksDirDraft(info.packsDir)
        setStorageError(null)
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setStorageError(error instanceof Error ? error.message : 'Storage paths could not be loaded.')
      })
      .finally(() => {
        if (!controller.signal.aborted) setStorageLoading(false)
      })
    fetchAppUpdateStatus({ signal: controller.signal })
      .then((info) => setAutoAppUpdates(info.enabled))
      .catch(() => undefined)
    return () => controller.abort()
  }, [])

  const summaries = useMemo(
    () => STARTER_COLLECTIONS.map((definition) => (
      summarizeStarterCollection(
        applyStarterAtlasOptions(definition, { scope: atlasScope, terrainTier, includeSettlementArt }),
        library.entries,
      )
    )),
    [atlasScope, includeSettlementArt, library.entries, terrainTier],
  )

  const optionalSizes = useMemo(() => {
    const byId = new Map(library.entries.map((entry) => [entry.resource.id, entry.resource.estimatedDownloadBytes]))
    const readerDef = STARTER_COLLECTIONS.find((item) => item.id === 'reader-and-atlas')
    const coreSummary = readerDef
      ? summarizeStarterCollection(
          applyStarterAtlasOptions(readerDef, { scope: 'core', terrainTier: 'off', includeSettlementArt: false }),
          library.entries,
        )
      : null
    const fullSummary = readerDef
      ? summarizeStarterCollection(
          applyStarterAtlasOptions(readerDef, { scope: 'full', terrainTier: 'default', includeSettlementArt: true }),
          library.entries,
        )
      : null
    return {
      terrainDefault: byId.get(TERRAIN_RELIEF_TIER_IDS.default) ?? null,
      terrainLow: byId.get(TERRAIN_RELIEF_TIER_IDS.low) ?? null,
      settlementArt: byId.get(SETTLEMENT_ART_RESOURCE_ID) ?? null,
      coreBytes: coreSummary && coreSummary.downloadBytes > 0 ? coreSummary.downloadBytes : null,
      fullBytes: fullSummary && fullSummary.downloadBytes > 0 ? fullSummary.downloadBytes : null,
    }
  }, [library.entries])

  const selectedSummary = summaries.find((item) => item.definition.id === selected) ?? summaries[0]
  const waitingForCatalog = selected !== 'start-empty' && library.loading

  const activeChoiceNeedsDownload =
    selected !== 'start-empty'
    && selectedSummary.entries.some(
      (entry) =>
        entry.state.status === 'available'
        || entry.state.status === 'paused'
        || entry.state.status === 'error',
    )

  const handleSaveFolderOverrides = async () => {
    if (savingFolders) return
    const patch: { dataDir?: string; packsDir?: string } = {}
    const trimmedData = dataDirDraft.trim()
    const trimmedPacks = packsDirDraft.trim()
    if (trimmedData && trimmedData !== storage?.dataDir) patch.dataDir = trimmedData
    if (trimmedPacks && trimmedPacks !== storage?.packsDir) patch.packsDir = trimmedPacks
    if (Object.keys(patch).length === 0) return
    setSavingFolders(true)
    setFolderStatus(null)
    try {
      await saveStorageLocations(patch)
      setFolderStatus('Saved folder location override. It takes effect the next time Study restarts.')
      showToast({ message: 'Folder preference saved for next restart' })
    } catch (error) {
      setFolderStatus(error instanceof Error ? error.message : 'Could not update folder locations.')
    } finally {
      setSavingFolders(false)
    }
  }

  const handleChooseFolder = async (target: 'data' | 'packs') => {
    const picked = await pickDesktopFolder(target === 'data' ? 'Choose Minnex Study data folder' : 'Choose Minnex pack store folder')
    if (!picked) return
    if (target === 'data') setDataDirDraft(picked)
    else setPacksDirDraft(picked)
  }

  const finishSetup = async (mode: 'selected' | 'skip') => {
    if (submitting || (mode === 'selected' && waitingForCatalog)) return
    setSubmitting(true)
    setSubmitError(null)

    writeSetupCompletedFastPath(true)
    try {
      await savePreferences({ setupCompleted: true })
    } catch {
      // Fast-path is already set; never block entering Study if preferences cannot be written now.
    }
    try {
      await saveAppUpdateSettings({ enabled: autoAppUpdates })
    } catch {
      // Best-effort sync of update check preference.
    }

    if (mode === 'skip' || selected === 'start-empty') {
      const destination: AppRoute = mode === 'skip' ? { view: 'atlas' } : { view: 'library', libraryTab: 'get' }
      onComplete(destination, [])
      return
    }

    const toQueue = orderStarterQueue(
      selectedSummary.entries.filter(
        (entry) =>
          entry.state.status === 'available'
          || entry.state.status === 'paused'
          || entry.state.status === 'error',
      ),
    )
    const queuedIds: string[] = []
    try {
      for (const entry of toQueue) {
        const action = entry.state.status === 'error' ? 'retry' : 'acquire'
        try {
          await library.runAction(entry.resource.id, action)
          queuedIds.push(entry.resource.id)
        } catch {
          // Individual pack failures surface in Library and the rail without trapping setup.
        }
      }
      const destination: AppRoute = selected === 'books-only' ? { view: 'reading' } : { view: 'atlas' }
      onComplete(destination, queuedIds)
    } catch (error) {
      setSubmitting(false)
      setSubmitError(error instanceof Error ? error.message : 'Could not start downloads right now.')
    }
  }

  const handleRadioKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = STARTER_COLLECTIONS.length
    let nextIndex: number | null = null
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') nextIndex = (index + 1) % count
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') nextIndex = (index - 1 + count) % count
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = count - 1
    if (nextIndex === null) return
    event.preventDefault()
    const nextId = STARTER_COLLECTIONS[nextIndex].id
    setSelected(nextId)
    optionButtons.current[nextId]?.focus()
  }

  const primaryLabel = submitting
    ? 'Starting\u2026'
    : waitingForCatalog
      ? 'Checking catalog\u2026'
      : selected === 'start-empty'
        ? 'Open Study'
        : 'Get started'

  const summarySizePart =
    selected === 'start-empty'
      ? 'No downloads selected; browse packs anytime in Library.'
      : selectedSummary.entries.length > 0
        ? `${selectedSummary.entries.length} offline packs (${formatStorageBytes(selectedSummary.downloadBytes)} download, ${formatStorageBytes(selectedSummary.diskBytes)} on disk). Downloads run in the background.`
        : library.loading
          ? 'Checking starter pack sizes\u2026'
          : 'Downloads run in the background so you can start reading right away.'

  const foldersChanged = Boolean(
    storage
    && ((dataDirDraft.trim() && dataDirDraft.trim() !== storage.dataDir)
      || (packsDirDraft.trim() && packsDirDraft.trim() !== storage.packsDir)),
  )

  return (
    <div
      data-screen="first-run-setup"
      className="fixed inset-0 flex flex-col overflow-y-auto overscroll-contain bg-study-base text-study-ink"
    >
      <MinnexAppSwitcher placement="setup" hideSharingLink />
      <main className="mx-auto flex min-h-full w-full max-w-[42rem] flex-col justify-center gap-5 px-5 py-10 sm:px-8">
        <header className="grid gap-2">
          <p className="text-reading flex items-baseline text-[1rem] leading-none font-medium tracking-[-0.01em] text-study-ink select-none">
            <span>minnex</span>
            <span
              aria-hidden="true"
              className="mx-[0.18rem] mb-[0.1rem] inline-block size-[0.3125rem] shrink-0 rounded-full bg-study-accent"
            />
            <span className="sr-only"> </span>
            <span>study</span>
          </p>
          <div className="grid gap-1">
            <h1 className="text-reading text-[1.75rem] leading-[1.15] font-medium tracking-[-0.015em] text-balance text-study-ink">
              Welcome to Minnex Study
            </h1>
            <p className="text-style-body max-w-[38rem] text-pretty text-study-muted">
              Read classic works, explore history on offline maps, and keep your notes local.
            </p>
          </div>
        </header>

        {/* Bold Default Summary Card (fits comfortably above the fold in 1280x720 with zero scroll) */}
        <section
          aria-labelledby="setup-default-summary-heading"
          className="grid gap-3 rounded-2xl bg-study-surface p-5 inset-ring inset-ring-study-ink/10"
        >
          <div className="grid gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="setup-default-summary-heading"
                className="text-reading text-[1.125rem] leading-[1.2] font-medium text-study-ink"
              >
                {selectedSummary.definition.title}
              </h2>
              {selectedSummary.definition.badge ? (
                <Badge tone="accent">{selectedSummary.definition.badge}</Badge>
              ) : null}
            </div>
            <p data-testid="setup-summary-line" className="text-style-meta text-pretty text-study-muted">
              {selected === 'reader-and-atlas'
                ? `Sets up Reader & World Atlas with offline historical maps and classic books. ${summarySizePart}`
                : selected === 'books-only'
                  ? `Sets up classic books only for offline reading with indexed people and places. ${summarySizePart}`
                  : summarySizePart}
            </p>
          </div>

          {storage && storage.warnings.length > 0 ? (
            <div
              role="note"
              className="grid gap-1 rounded-xl border border-study-warning/35 border-l-[3px] border-l-study-warning bg-study-warning/8 px-3.5 py-2"
            >
              <div className="flex items-center gap-1.5 text-style-meta font-medium text-study-warning-text">
                <ExclamationTriangleIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
                <span>Folder location note</span>
              </div>
              {storage.warnings.map((warning) => (
                <p key={`${warning.key}:${warning.path}`} className="text-style-meta leading-snug text-pretty text-study-text">
                  {warning.text}
                </p>
              ))}
            </div>
          ) : null}

          {!library.online && selected !== 'start-empty' ? (
            <p role="status" className="text-style-meta text-pretty text-study-warning-text">
              You appear to be offline. You can start empty now and download packs from Library when you reconnect.
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button
              tone="primary"
              disabled={submitting || waitingForCatalog || (!library.online && selected !== 'start-empty' && activeChoiceNeedsDownload)}
              onClick={() => void finishSetup('selected')}
              data-testid="setup-primary-cta"
            >
              {primaryLabel}
            </Button>
            <Button
              tone="ghost"
              disabled={submitting}
              onClick={() => void finishSetup('skip')}
            >
              Skip for now
            </Button>
          </div>

          {submitError ? (
            <p role="alert" className="text-style-meta text-study-danger-text">
              {submitError}
            </p>
          ) : null}
        </section>

        {/* Collapsed Advanced Disclosure */}
        <section className="overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
          <button
            type="button"
            aria-expanded={customizeOpen}
            aria-controls="setup-customize-panel"
            data-testid="setup-customize-toggle"
            onClick={() => setCustomizeOpen((current) => !current)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-style-body font-medium text-study-ink transition-colors hover:bg-study-overlay focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent"
          >
            <span>Customize setup</span>
            <ChevronDownIcon
              aria-hidden="true"
              className={mergeClassNames(
                'size-4 shrink-0 fill-study-muted transition-transform duration-150',
                customizeOpen && 'rotate-180',
              )}
            />
          </button>

          {customizeOpen ? (
            <div
              id="setup-customize-panel"
              data-testid="setup-customize-panel"
              className="grid gap-4 border-t border-study-border px-4 py-4"
            >
              {/* Starter collection choices (Books only / Start empty / Reader & World Atlas) */}
              <div className="grid gap-2">
                <p id="setup-collection-heading" className="text-style-meta font-medium text-study-ink">
                  Starter collection
                </p>
                <div role="radiogroup" aria-labelledby="setup-collection-heading" className="grid gap-2">
                  {summaries.map((item, index) => {
                    const isSelected = selected === item.definition.id
                    const isEmptyChoice = item.definition.id === 'start-empty'
                    const sizeText = isEmptyChoice
                      ? 'No downloads'
                      : item.entries.length > 0
                        ? `${formatStorageBytes(item.downloadBytes)} download, ${formatStorageBytes(item.diskBytes)} on disk`
                        : library.loading
                          ? 'Checking sizes\u2026'
                          : null
                    const showTerrainToggle = isSelected && item.definition.id === 'reader-and-atlas'

                    return (
                      <div
                        key={item.definition.id}
                        className={mergeClassNames(
                          'overflow-hidden rounded-xl bg-study-base transition-colors',
                          isSelected
                            ? 'ring-2 ring-study-accent'
                            : 'inset-ring inset-ring-study-ink/12 hover:bg-study-overlay',
                        )}
                      >
                        <button
                          ref={(node) => {
                            optionButtons.current[item.definition.id] = node
                          }}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          tabIndex={isSelected ? 0 : -1}
                          onClick={() => setSelected(item.definition.id)}
                          onKeyDown={(event) => handleRadioKeyDown(event, index)}
                          className="flex w-full items-start gap-3 px-3.5 py-2.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent"
                        >
                          <span
                            aria-hidden="true"
                            className={mergeClassNames(
                              'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
                              isSelected
                                ? 'border-study-accent bg-study-accent text-study-accent-ink'
                                : 'border-study-ink/25 bg-study-surface',
                            )}
                          >
                            {isSelected ? <CheckIcon className="size-3 fill-current" /> : null}
                          </span>
                          <span className="grid min-w-0 flex-1 gap-0.5">
                            <span className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-style-section leading-snug text-study-ink">
                                {item.definition.id === 'books-only' ? 'Books only' : item.definition.title}
                              </span>
                              {sizeText ? (
                                <span className="text-style-meta font-medium tabular-nums text-study-muted">{sizeText}</span>
                              ) : null}
                            </span>
                            <span className="text-[12.5px] leading-[1.35] text-pretty text-study-muted">
                              {item.definition.description}
                            </span>
                          </span>
                        </button>

                        {showTerrainToggle ? (
                          <div
                            role="group"
                            aria-label="Terrain detail and atlas options"
                            className="grid gap-2 border-t border-study-ink/8 bg-study-elevated/70 px-3.5 py-2.5 sm:pl-10"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-style-meta font-medium text-study-text">Atlas size</span>
                                <button
                                  type="button"
                                  aria-pressed={atlasScope === 'full'}
                                  onClick={() => {
                                    setAtlasScope('full')
                                    setTerrainTier('default')
                                    setIncludeSettlementArt(true)
                                  }}
                                  className={mergeClassNames(
                                    'min-h-6 rounded-full px-2.5 py-0.5 text-style-meta tabular-nums transition-colors',
                                    atlasScope === 'full'
                                      ? 'bg-study-accent-soft font-medium text-study-accent-text inset-ring inset-ring-study-accent/30'
                                      : 'bg-study-surface text-study-muted inset-ring inset-ring-study-ink/10 hover:text-study-ink',
                                  )}
                                >
                                  {optionalSizes.fullBytes ? `Complete (${formatStorageBytes(optionalSizes.fullBytes)})` : 'Complete'}
                                </button>
                                <button
                                  type="button"
                                  aria-pressed={atlasScope === 'core'}
                                  onClick={() => {
                                    setAtlasScope('core')
                                    setTerrainTier('off')
                                    setIncludeSettlementArt(false)
                                  }}
                                  className={mergeClassNames(
                                    'min-h-6 rounded-full px-2.5 py-0.5 text-style-meta tabular-nums transition-colors',
                                    atlasScope === 'core'
                                      ? 'bg-study-accent-soft font-medium text-study-accent-text inset-ring inset-ring-study-accent/30'
                                      : 'bg-study-surface text-study-muted inset-ring inset-ring-study-ink/10 hover:text-study-ink',
                                  )}
                                >
                                  {optionalSizes.coreBytes ? `Core (${formatStorageBytes(optionalSizes.coreBytes)})` : 'Core'}
                                </button>
                              </div>
                              <button
                                type="button"
                                aria-pressed={includeSettlementArt}
                                onClick={() => setIncludeSettlementArt((current) => !current)}
                                className={mergeClassNames(
                                  'inline-flex min-h-6 items-center gap-1 rounded-full px-2.5 py-0.5 text-style-meta tabular-nums transition-colors',
                                  includeSettlementArt
                                    ? 'bg-study-accent-soft font-medium text-study-accent-text inset-ring inset-ring-study-accent/30'
                                    : 'bg-study-surface text-study-muted inset-ring inset-ring-study-ink/10 hover:text-study-ink',
                                )}
                              >
                                {includeSettlementArt ? <CheckIcon aria-hidden="true" className="size-3 fill-current" /> : null}
                                {optionalSizes.settlementArt ? `City illustrations (${formatStorageBytes(optionalSizes.settlementArt)})` : 'City illustrations'}
                              </button>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-style-meta font-medium text-study-text">Terrain detail</span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {([
                                  { id: 'default' as const, label: 'Sharp', bytes: optionalSizes.terrainDefault },
                                  { id: 'low' as const, label: 'Compact', bytes: optionalSizes.terrainLow },
                                  { id: 'off' as const, label: 'Off', bytes: null },
                                ]).map((option) => {
                                  const active = terrainTier === option.id
                                  return (
                                    <button
                                      key={option.id}
                                      type="button"
                                      aria-pressed={active}
                                      onClick={() => setTerrainTier(option.id)}
                                      className={mergeClassNames(
                                        'min-h-6 rounded-full px-2.5 py-0.5 text-style-meta tabular-nums transition-colors',
                                        active
                                          ? 'bg-study-accent-soft font-medium text-study-accent-text inset-ring inset-ring-study-accent/30'
                                          : 'bg-study-surface text-study-muted inset-ring inset-ring-study-ink/10 hover:text-study-ink',
                                      )}
                                    >
                                      {option.bytes ? `${option.label} (${formatStorageBytes(option.bytes)})` : option.label}
                                    </button>
                                  )
                                })}
                              </div>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Storage folder overrides */}
              <div className="grid gap-2 border-t border-study-border pt-3">
                <p className="text-style-meta font-medium text-study-ink">Storage folders</p>
                {storageLoading ? (
                  <p className="text-style-meta text-study-muted">Checking local folders&hellip;</p>
                ) : storage ? (
                  <div className="grid gap-2.5">
                    <div className="grid gap-1">
                      <label htmlFor="setup-data-folder" className="flex items-center gap-1.5 text-style-meta font-medium text-study-text">
                        <FolderIcon aria-hidden="true" className="size-3.5 shrink-0 fill-study-muted" />
                        <span>Data folder</span>
                      </label>
                      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
                        <input
                          id="setup-data-folder"
                          type="text"
                          value={dataDirDraft}
                          onChange={(event) => setDataDirDraft(event.target.value)}
                          placeholder={storage.dataDir}
                          className="min-h-8 min-w-0 flex-1 rounded-lg bg-study-base px-2.5 py-1 font-mono text-xs text-study-ink inset-ring inset-ring-study-ink/15 focus:outline-2 focus:outline-study-accent"
                        />
                        {hasDesktopPicker ? (
                          <Button tone="secondary" size="compact" onClick={() => void handleChooseFolder('data')}>
                            Choose
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    <div className="grid gap-1">
                      <label htmlFor="setup-packs-folder" className="flex items-center gap-1.5 text-style-meta font-medium text-study-text">
                        <FolderIcon aria-hidden="true" className="size-3.5 shrink-0 fill-study-muted" />
                        <span>Pack store</span>
                      </label>
                      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
                        <input
                          id="setup-packs-folder"
                          type="text"
                          value={packsDirDraft}
                          onChange={(event) => setPacksDirDraft(event.target.value)}
                          placeholder={storage.packsDir}
                          className="min-h-8 min-w-0 flex-1 rounded-lg bg-study-base px-2.5 py-1 font-mono text-xs text-study-ink inset-ring inset-ring-study-ink/15 focus:outline-2 focus:outline-study-accent"
                        />
                        {hasDesktopPicker ? (
                          <Button tone="secondary" size="compact" onClick={() => void handleChooseFolder('packs')}>
                            Choose
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    {foldersChanged ? (
                      <div>
                        <Button
                          tone="secondary"
                          size="compact"
                          disabled={savingFolders}
                          onClick={() => void handleSaveFolderOverrides()}
                        >
                          {savingFolders ? 'Saving\u2026' : 'Save folder changes'}
                        </Button>
                      </div>
                    ) : null}
                    {folderStatus ? (
                      <p role="status" className="text-style-meta text-study-muted">
                        {folderStatus}
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-style-meta text-study-muted">
                    {storageError ?? 'Storage folders are managed locally on this device.'}
                  </p>
                )}
              </div>

              {/* Automatic update checks toggle */}
              <div className="border-t border-study-border pt-3">
                <Toggle
                  name="setupAutoAppUpdates"
                  label="Check for app and security updates"
                  description="Check minnex.app once a day for app and security updates (sends app version and OS only; no device ID or IP logging)."
                  checked={autoAppUpdates}
                  onChange={setAutoAppUpdates}
                />
              </div>
            </div>
          ) : null}
        </section>

        <p className="text-[11.5px] leading-snug text-pretty text-study-faint">{STARTER_LICENSE_SUMMARY}</p>
      </main>
    </div>
  )
}
