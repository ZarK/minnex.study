import { CheckIcon, ExclamationTriangleIcon, FolderIcon } from '@heroicons/react/16/solid'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import { MinnexAppSwitcher } from '../components/layout/MinnexAppSwitcher'
import { mergeClassNames } from '../components/merge-class-names'
import { Badge, Button } from '../components/primitives'
import type { useResourceLibrary } from '../resources/resource-api'
import {
  STARTER_COLLECTIONS,
  STARTER_LICENSE_SUMMARY,
  TERRAIN_RELIEF_TIER_IDS,
  fetchStorageInfo,
  formatStorageBytes,
  orderStarterQueue,
  savePreferences,
  starterCollectionWithTerrainTier,
  summarizeStarterCollection,
  writeSetupCompletedFastPath,
  type StarterCollectionId,
  type StorageInfo,
  type TerrainReliefTier,
} from '../resources/settings-api'
import type { AppRoute } from './app-routes'
import type { WorkspaceProperties } from './workspace-contract'

export interface FirstRunSetupWorkspaceProperties extends WorkspaceProperties {
  library: ReturnType<typeof useResourceLibrary>
  onComplete: (destination: AppRoute, queuedResourceIds: readonly string[]) => void
}

export function FirstRunSetupWorkspace({ library, onComplete }: FirstRunSetupWorkspaceProperties) {
  const [selected, setSelected] = useState<StarterCollectionId>('reader-and-atlas')
  const [terrainTier, setTerrainTier] = useState<TerrainReliefTier>('default')
  const [storage, setStorage] = useState<StorageInfo | null>(null)
  const [storageLoading, setStorageLoading] = useState(true)
  const [storageError, setStorageError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const optionButtons = useRef<Partial<Record<StarterCollectionId, HTMLButtonElement | null>>>({})

  useEffect(() => {
    const controller = new AbortController()
    fetchStorageInfo({ signal: controller.signal })
      .then((info) => {
        setStorage(info)
        setStorageError(null)
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setStorageError(error instanceof Error ? error.message : 'Storage paths could not be loaded.')
      })
      .finally(() => {
        if (!controller.signal.aborted) setStorageLoading(false)
      })
    return () => controller.abort()
  }, [])

  const summaries = useMemo(
    () => STARTER_COLLECTIONS.map((definition) => (
      summarizeStarterCollection(starterCollectionWithTerrainTier(definition, terrainTier), library.entries)
    )),
    [library.entries, terrainTier],
  )

  const terrainTierSizes = useMemo(() => {
    const byId = new Map(library.entries.map((entry) => [entry.resource.id, entry.resource.estimatedDownloadBytes]))
    return {
      default: byId.get(TERRAIN_RELIEF_TIER_IDS.default) ?? null,
      low: byId.get(TERRAIN_RELIEF_TIER_IDS.low) ?? null,
    }
  }, [library.entries])

  const selectedSummary = summaries.find((item) => item.definition.id === selected) ?? summaries[0]

  const waitingForCatalog = selected !== 'start-empty' && library.loading

  const activeChoiceNeedsDownload =
    selected !== 'start-empty' &&
    selectedSummary.entries.some(
      (entry) =>
        entry.state.status === 'available' ||
        entry.state.status === 'paused' ||
        entry.state.status === 'error',
    )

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

    if (mode === 'skip' || selected === 'start-empty') {
      const destination: AppRoute = mode === 'skip' ? { view: 'atlas' } : { view: 'library', libraryTab: 'get' }
      onComplete(destination, [])
      return
    }

    const toQueue = orderStarterQueue(
      selectedSummary.entries.filter(
        (entry) =>
          entry.state.status === 'available' ||
          entry.state.status === 'paused' ||
          entry.state.status === 'error',
      ),
    )
    const queuedIds: string[] = []
    try {
      // Enqueue sequentially in priority order so ResourceStore's FIFO worker queue
      // finishes lightweight core borders, rulers, settlements, landmarks, and the
      // prebuilt index before heavy 278 MB terrain relief archives.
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

  const primaryLabel =
    selected === 'start-empty'
      ? 'Open Study'
      : submitting
        ? 'Starting\u2026'
        : waitingForCatalog
          ? 'Checking catalog\u2026'
          : activeChoiceNeedsDownload
            ? 'Download & open Study'
            : 'Open Study'

  const selectionSummaryLine =
    selected === 'start-empty'
      ? 'No downloads selected'
      : selectedSummary.entries.length > 0
        ? `${selectedSummary.entries.length} offline packs \u00b7 ${formatStorageBytes(selectedSummary.downloadBytes)} download \u00b7 ${formatStorageBytes(selectedSummary.diskBytes)} on disk`
        : library.loading
          ? 'Calculating pack sizes\u2026'
          : 'Starter packs ready in Library'

  return (
    <div
      data-screen="first-run-setup"
      className="fixed inset-0 flex flex-col overflow-y-auto overscroll-contain bg-study-base text-study-ink"
    >
      <MinnexAppSwitcher placement="setup" hideSharingLink />
      <main className="mx-auto flex min-h-full w-full max-w-[52rem] flex-col justify-center gap-3.5 px-5 pt-14 pb-3 sm:px-8 md:py-4">
        <header className="flex flex-col gap-1.5">
          <p className="text-reading flex items-baseline text-[1rem] leading-none font-medium tracking-[-0.01em] text-study-ink select-none">
            <span>minnex</span>
            <span
              aria-hidden="true"
              className="mx-[0.18rem] mb-[0.1rem] inline-block size-[0.3125rem] shrink-0 rounded-full bg-study-accent"
            />
            <span className="sr-only"> </span>
            <span>study</span>
          </p>
          <div className="grid gap-0.5">
            <h1 className="text-reading text-[1.5rem] leading-[1.15] font-medium tracking-[-0.015em] text-balance text-study-ink">
              Welcome to Minnex Study
            </h1>
            <p className="text-style-meta max-w-[44rem] text-pretty text-study-muted">
              Read classic works, explore history on offline maps, and keep your notes local.
            </p>
          </div>
        </header>

        <section aria-labelledby="setup-storage-heading" className="grid gap-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <h2 id="setup-storage-heading" className="text-reading text-[1rem] leading-[1.2] font-medium text-study-ink">
              Where Study keeps your files
            </h2>
            <p className="text-style-meta text-pretty text-study-muted">
              Your books, maps, highlights, and notes stay in plain folders on this device.
            </p>
          </div>

          <div className="overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
            {storageLoading ? (
              <p className="px-3.5 py-2 text-style-meta text-study-muted">Checking local folders&hellip;</p>
            ) : storage ? (
              <div className="grid divide-y divide-study-border sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] sm:divide-x sm:divide-y-0">
                <div className="grid min-w-0 gap-0.5 px-3.5 py-2">
                  <div className="flex items-center gap-1.5 text-style-meta font-medium text-study-ink">
                    <FolderIcon aria-hidden="true" className="size-3.5 shrink-0 fill-study-muted" />
                    <span>Data folder</span>
                  </div>
                  <p title={storage.dataDir} className="truncate font-mono text-[11.5px] leading-snug text-study-text select-all">
                    {storage.dataDir}
                  </p>
                </div>
                <div className="grid min-w-0 gap-0.5 px-3.5 py-2">
                  <div className="flex items-center gap-1.5 text-style-meta font-medium text-study-ink">
                    <FolderIcon aria-hidden="true" className="size-3.5 shrink-0 fill-study-muted" />
                    <span>Pack store</span>
                  </div>
                  <p title={storage.packsDir} className="truncate font-mono text-[11.5px] leading-snug text-study-text select-all">
                    {storage.packsDir}
                  </p>
                </div>
              </div>
            ) : (
              <p className="px-3.5 py-2 text-style-meta text-study-muted">
                {storageError ?? 'Storage folders are managed locally on this device.'}
              </p>
            )}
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
        </section>

        <section aria-labelledby="setup-collection-heading" className="grid gap-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <h2 id="setup-collection-heading" className="text-reading text-[1rem] leading-[1.2] font-medium text-study-ink">
              Choose a starter collection
            </h2>
            <p className="text-style-meta text-pretty text-study-muted">
              Downloads run in the background so you can open Study right away. Add or remove packs anytime in Library.
            </p>
          </div>

          <div role="radiogroup" aria-labelledby="setup-collection-heading" className="grid gap-2">
            {summaries.map((item, index) => {
              const isSelected = selected === item.definition.id
              const isEmptyChoice = item.definition.id === 'start-empty'
              const sizeText = isEmptyChoice
                ? 'No downloads'
                : item.entries.length > 0
                  ? `${formatStorageBytes(item.downloadBytes)} download \u00b7 ${formatStorageBytes(item.diskBytes)} on disk`
                  : library.loading
                    ? 'Checking sizes\u2026'
                    : null
              const showTerrainToggle = isSelected && item.definition.id === 'reader-and-atlas'

              return (
                <div
                  key={item.definition.id}
                  className={mergeClassNames(
                    'overflow-hidden rounded-xl bg-study-surface transition-colors',
                    isSelected
                      ? 'ring-2 ring-study-accent'
                      : 'inset-ring inset-ring-study-ink/12 hover:bg-study-overlay hover:inset-ring-study-ink/25',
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
                          : 'border-study-ink/25 bg-study-base',
                      )}
                    >
                      {isSelected ? <CheckIcon className="size-3 fill-current" /> : null}
                    </span>
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="text-style-section leading-snug text-study-ink">{item.definition.title}</span>
                          {item.definition.badge ? (
                            <Badge tone="accent">
                              {item.definition.badge}
                            </Badge>
                          ) : null}
                        </span>
                        {sizeText ? (
                          <span className="text-style-meta font-medium tabular-nums text-study-muted">{sizeText}</span>
                        ) : null}
                      </span>
                      <span className="text-[12.5px] leading-[1.35] text-pretty text-study-muted">{item.definition.description}</span>
                      {!isEmptyChoice && item.installedCount > 0 ? (
                        <span className="text-style-meta text-study-success-text">
                          {item.installedCount} of {item.entries.length} already on this device
                        </span>
                      ) : null}
                    </span>
                  </button>
                  {showTerrainToggle ? (
                    <div
                      role="group"
                      aria-label="Offline terrain relief detail"
                      className="flex flex-wrap items-center justify-between gap-2 border-t border-study-ink/8 bg-study-elevated/70 px-3.5 py-1.5 sm:pl-10"
                    >
                      <span className="text-style-meta font-medium text-study-text">Terrain relief detail</span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {([
                          { id: 'default' as const, label: 'Default (sharp)', bytes: terrainTierSizes.default },
                          { id: 'low' as const, label: 'Compact', bytes: terrainTierSizes.low },
                        ]).map((option) => {
                          const active = terrainTier === option.id
                          return (
                            <button
                              key={option.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setTerrainTier(option.id)}
                              className={mergeClassNames(
                                'min-h-6 rounded-full px-2.5 py-0.5 text-style-meta tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent',
                                active
                                  ? 'bg-study-accent-soft font-medium text-study-accent-text inset-ring inset-ring-study-accent/30'
                                  : 'bg-study-surface text-study-muted inset-ring inset-ring-study-ink/10 hover:text-study-ink',
                              )}
                            >
                              {option.bytes ? `${option.label} · ${formatStorageBytes(option.bytes)}` : option.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>

          {!library.online && selected !== 'start-empty' ? (
            <p role="status" className="text-style-meta text-pretty text-study-warning-text">
              You appear to be offline. You can start empty now and download packs from Library when you reconnect.
            </p>
          ) : null}

          <p className="text-[11.5px] leading-snug text-pretty text-study-faint">{STARTER_LICENSE_SUMMARY}</p>
        </section>

        <footer className="sticky bottom-0 z-10 -mx-5 flex flex-col gap-2.5 border-t panel-divider bg-study-base/95 px-5 py-2.5 backdrop-blur-xs sm:-mx-8 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <p className="text-style-meta tabular-nums text-study-muted">{selectionSummaryLine}</p>
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <Button
              tone="ghost"
              disabled={submitting}
              onClick={() => void finishSetup('skip')}
              className="max-sm:flex-1"
            >
              Skip for now
            </Button>
            <Button
              tone="primary"
              disabled={submitting || waitingForCatalog || (!library.online && selected !== 'start-empty' && activeChoiceNeedsDownload)}
              onClick={() => void finishSetup('selected')}
              className="max-sm:flex-1"
            >
              {primaryLabel}
            </Button>
          </div>
        </footer>

        {submitError ? (
          <p role="alert" className="text-style-meta text-study-danger-text">
            {submitError}
          </p>
        ) : null}
      </main>
    </div>
  )
}
