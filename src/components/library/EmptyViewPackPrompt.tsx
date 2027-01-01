import { ArrowPathIcon, CloudArrowDownIcon } from '@heroicons/react/16/solid'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { Button } from '../primitives'
import { useResourceLibrary, type ResourceEntry, type ResourceStatus } from '../../resources/resource-api'
import { downloadPercentage, formatBytes, formatFailureMessage, isOnDevice } from '../../screens/library-shelf'

const IN_FLIGHT_STATUSES = new Set<ResourceStatus>(['queued', 'downloading', 'verifying', 'activating', 'indexing'])

export interface SuggestedPackItem {
  id: string
  note?: string
}

export interface EmptyViewPackPromptProperties {
  icon?: ReactNode
  heading: string
  explanation: string
  libraryLabel?: string
  suggestedPacks: readonly SuggestedPackItem[]
  onInstalled?: () => void
  onOpenLibrary: (item?: string) => void
  secondaryAction?: { label: string; onClick: () => void }
}

function packProgressText(entry: ResourceEntry): string {
  const { status } = entry.state
  if (status === 'verifying') return `Verifying ${entry.resource.title}…`
  if (status === 'activating') return `Finishing ${entry.resource.title}…`
  if (status === 'indexing') return `Indexing ${entry.resource.title}…`
  if (status === 'queued') return `Queued ${entry.resource.title}…`
  const pct = downloadPercentage(entry.state)
  return pct !== null && pct > 0
    ? `Downloading ${entry.resource.title}… ${pct}%`
    : `Downloading ${entry.resource.title}…`
}

// Calm empty-state card shown when a workspace has no packs downloaded yet (for example after
// choosing Skip for now / Start empty): explains why the view is empty, names the exact packs
// that populate it with download sizes, and provides direct 1-click Download buttons right here.
export function EmptyViewPackPrompt({
  explanation,
  heading,
  icon,
  libraryLabel = 'Browse Library',
  onInstalled,
  onOpenLibrary,
  secondaryAction,
  suggestedPacks,
}: EmptyViewPackPromptProperties) {
  const library = useResourceLibrary()
  const [startingId, setStartingId] = useState<string | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const notifiedInstalled = useRef(false)

  const resolvedPacks = suggestedPacks
    .map((suggestion) => {
      const entry = library.entries.find((candidate) => candidate.resource.id === suggestion.id) ?? null
      return entry ? { suggestion, entry } : null
    })
    .filter((item): item is { suggestion: SuggestedPackItem; entry: ResourceEntry } => item !== null)

  const activePack = resolvedPacks.find(({ entry }) => IN_FLIGHT_STATUSES.has(entry.state.status))?.entry ?? null
  const installedPack = resolvedPacks.find(({ entry }) => isOnDevice(entry))?.entry ?? null

  useEffect(() => {
    if (installedPack && !notifiedInstalled.current) {
      notifiedInstalled.current = true
      onInstalled?.()
    }
  }, [installedPack, onInstalled])

  const startDownload = async (entry: ResourceEntry) => {
    setLocalError(null)
    setStartingId(entry.resource.id)
    try {
      const action = entry.state.status === 'error' || entry.state.status === 'paused' ? 'retry' : 'acquire'
      const result = await library.runAction(entry.resource.id, action)
      if (result.payload.failure) {
        setLocalError(formatFailureMessage({ ...entry, state: { ...entry.state, failure: result.payload.failure } }, false))
      }
    } catch {
      onOpenLibrary(entry.resource.id)
    } finally {
      setStartingId(null)
    }
  }

  return (
    <section className="grid min-h-full place-items-center px-6 py-12">
      <div className="grid w-full max-w-lg gap-4 rounded-2xl bg-study-surface p-6 text-center shadow-sm inset-ring inset-ring-study-ink/10 sm:p-8">
        {icon ? <div className="mx-auto text-study-dim">{icon}</div> : null}
        <div className="grid gap-1.5">
          <h2 className="text-reading text-balance text-2xl/8 font-medium text-study-ink">{heading}</h2>
          <p className="text-pretty text-style-body text-study-muted">{explanation}</p>
        </div>

        {activePack ? (
          <div role="status" className="grid gap-2 rounded-xl bg-study-elevated/80 px-4 py-3 text-center inset-ring inset-ring-study-ink/8">
            <p className="text-style-meta font-medium tabular-nums text-study-ink">{packProgressText(activePack)}</p>
            <div className="pt-0.5">
              <Button size="compact" tone="ghost" onClick={() => onOpenLibrary(activePack.resource.id)}>
                View in Library
              </Button>
            </div>
          </div>
        ) : resolvedPacks.length > 0 ? (
          <ul role="list" className="grid gap-2 text-left">
            {resolvedPacks.map(({ entry, suggestion }, index) => {
              const size = formatBytes(entry.resource.estimatedDownloadBytes)
              const failed = entry.state.status === 'error'
              const busy = startingId === entry.resource.id || library.busyResource === entry.resource.id
              return (
                <li
                  key={entry.resource.id}
                  className="grid gap-2 rounded-xl bg-study-elevated/70 px-3.5 py-2.5 inset-ring inset-ring-study-ink/8 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
                >
                  <div className="grid min-w-0 gap-0.5">
                    <span className="truncate text-style-body font-medium text-study-ink">{entry.resource.title}</span>
                    <span className="text-pretty text-style-meta text-study-muted">
                      {suggestion.note ?? entry.resource.summary}
                    </span>
                    {failed ? (
                      <span className="text-pretty text-style-meta text-study-danger-text">
                        {formatFailureMessage(entry, false)}
                      </span>
                    ) : null}
                  </div>
                  <Button
                    size="compact"
                    tone={index === 0 ? 'primary' : 'secondary'}
                    disabled={busy || !library.online}
                    onClick={() => void startDownload(entry)}
                  >
                    {failed
                      ? <ArrowPathIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                      : <CloudArrowDownIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />}
                    {failed ? 'Try again' : size ? `Download · ${size}` : 'Download'}
                  </Button>
                </li>
              )
            })}
          </ul>
        ) : null}

        {localError ? (
          <p role="alert" className="text-pretty text-style-meta text-study-danger-text">{localError}</p>
        ) : null}

        {!library.online && !activePack ? (
          <p className="text-pretty text-style-meta text-study-muted">Connect to the internet to download packs, or add a local book in Library.</p>
        ) : null}

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <Button tone={suggestedPacks.length === 0 ? 'primary' : 'secondary'} onClick={() => onOpenLibrary()}>
            {libraryLabel}
          </Button>
          {secondaryAction ? (
            <Button tone="ghost" onClick={secondaryAction.onClick}>
              {secondaryAction.label}
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  )
}
