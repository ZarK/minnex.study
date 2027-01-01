import { CheckIcon, ClipboardDocumentIcon, ExclamationTriangleIcon, XMarkIcon } from '@heroicons/react/16/solid'
import { useEffect, useState } from 'react'

import { mergeClassNames } from '../merge-class-names'
import { Button } from '../primitives'
import {
  deriveAppUpdateBanner,
  fetchAppUpdateStatus,
  installAppUpdate,
  restorePreviousAppVersion,
  type AppUpdateStatus,
} from '../../resources/app-updates-api'
import { showToast } from './toast-channel'

export interface AppUpdateBannerProperties {
  onOpenUpdatesSettings: () => void
}

export function AppUpdateBanner({ onOpenUpdatesSettings }: AppUpdateBannerProperties) {
  const [status, setStatus] = useState<AppUpdateStatus | null>(null)
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [copiedCommand, setCopiedCommand] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    fetchAppUpdateStatus({ signal: controller.signal })
      .then((next) => setStatus(next))
      .catch(() => undefined)
    return () => controller.abort()
  }, [])

  const banner = deriveAppUpdateBanner(status, dismissed)
  if (!banner) return null

  const handlePrimary = async () => {
    if (busy) return
    if (banner.primaryAction === 'settings') {
      onOpenUpdatesSettings()
      return
    }
    if (banner.primaryAction === 'download') {
      if (banner.downloadUrl) {
        window.open(banner.downloadUrl, '_blank', 'noopener,noreferrer')
      }
      return
    }
    setBusy(true)
    try {
      if (banner.primaryAction === 'restore-previous') {
        await restorePreviousAppVersion()
        showToast({ message: 'Restoring previous version' })
      } else {
        const result = await installAppUpdate()
        if (result.manual && result.downloadUrl) {
          window.open(result.downloadUrl, '_blank', 'noopener,noreferrer')
        } else if (result.installed) {
          showToast({ message: 'Restarting to install update' })
        } else {
          onOpenUpdatesSettings()
        }
      }
    } catch (error) {
      showToast({ message: error instanceof Error ? error.message : 'Update action could not start.' })
    } finally {
      setBusy(false)
    }
  }

  const handleCopyCommand = async () => {
    if (!banner.manualCommand) return
    try {
      await navigator.clipboard?.writeText(banner.manualCommand)
      setCopiedCommand(true)
      showToast({ message: 'Upgrade command copied' })
      window.setTimeout(() => setCopiedCommand(false), 2_000)
    } catch {
      showToast({ message: 'Select and copy the upgrade command shown.' })
    }
  }

  return (
    <aside
      role={banner.kind === 'security' || banner.kind === 'rollback' ? 'alert' : 'status'}
      data-testid="app-update-banner"
      data-update-category={banner.kind}
      className={mergeClassNames(
        'fixed right-4 bottom-4 left-4 z-40 mx-auto flex max-w-[44rem] flex-col gap-2 rounded-xl px-4 py-3 shadow-lg backdrop-blur-sm sm:flex-row sm:items-center sm:justify-between',
        banner.tone === 'warning'
          ? 'border border-study-warning/40 border-l-[3px] border-l-study-warning bg-study-surface text-study-ink'
          : banner.tone === 'accent'
            ? 'border border-study-accent/35 border-l-[3px] border-l-study-accent bg-study-surface text-study-ink'
            : 'border border-study-border bg-study-surface/95 text-study-ink',
      )}
    >
      <div className="grid min-w-0 flex-1 gap-0.5">
        <div className="flex items-center gap-1.5 text-style-body font-medium text-study-ink">
          {banner.tone === 'warning' ? (
            <ExclamationTriangleIcon aria-hidden="true" className="size-4 shrink-0 fill-study-warning" />
          ) : null}
          <span>{banner.title}</span>
        </div>
        <p className="text-style-meta text-pretty text-study-muted">{banner.message}</p>
        {banner.detail ? <p className="text-style-meta text-pretty text-study-text">{banner.detail}</p> : null}
        {banner.manualCommand ? (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <code className="rounded bg-study-base px-2 py-1 font-mono text-xs text-study-text inset-ring inset-ring-study-ink/10 select-all">
              {banner.manualCommand}
            </code>
            <Button tone="secondary" size="compact" onClick={() => void handleCopyCommand()}>
              {copiedCommand ? (
                <CheckIcon aria-hidden="true" className="size-3.5 fill-current" />
              ) : (
                <ClipboardDocumentIcon aria-hidden="true" className="size-3.5 fill-current" />
              )}
              {copiedCommand ? 'Copied' : 'Copy command'}
            </Button>
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <Button tone="primary" size="compact" disabled={busy} onClick={() => void handlePrimary()}>
          {busy ? 'Working\u2026' : banner.primaryLabel}
        </Button>
        {banner.dismissible ? (
          <Button
            tone="ghost"
            size="compact"
            aria-label={banner.kind === 'migration' ? 'Later' : 'Dismiss update notice'}
            onClick={() => setDismissed((prev) => new Set([...prev, banner.key]))}
          >
            {banner.kind === 'migration' ? 'Later' : <XMarkIcon aria-hidden="true" className="size-4 fill-current" />}
          </Button>
        ) : null}
      </div>
    </aside>
  )
}
