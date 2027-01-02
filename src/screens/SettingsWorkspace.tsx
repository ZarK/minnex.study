import { ArrowPathIcon, CheckIcon, ClipboardDocumentIcon, ExclamationTriangleIcon, FolderIcon, TrashIcon } from '@heroicons/react/16/solid'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'

import { ApplicationShell } from '../components/layout/ApplicationShell'
import { SourcePreviewLink } from '../components/knowledge/SourcePreviewLink'
import { TextScaleControl } from '../components/layout/TextScaleControl'
import { usePanelSide, type PanelSide } from '../components/layout/panel-side'
import { useShell } from '../components/layout/shell-context'
import { shellLayoutFlags, useShellLayoutMode } from '../components/layout/shell-layout'
import { textScalePercent, useTextScale } from '../components/layout/text-scale'
import { showToast } from '../components/layout/toast-channel'
import { mergeClassNames } from '../components/merge-class-names'
import { Badge, Button, Chip, Disclosure, SegmentedControl, Toggle } from '../components/primitives'
import { useThemePreference, type ThemePreference } from '../components/theme'
import {
  closePairingInvite,
  closePairingSession,
  createPairingSession,
  deviceKindLabel,
  fetchNetworkStatus,
  formatCountdown,
  formatDeviceTimestamp,
  formatTransportSecurityLine,
  hasTailscaleSupport,
  remainingPairingSeconds,
  renamePairedDevice,
  revokePairedDevice,
  toSafeSvgDataUrl,
  updateComputerName,
  updateNetworkSettings,
  type NetworkStatus,
  type PairingAddressOption,
} from '../resources/network-api'
import {
  checkForAppUpdates,
  fetchAppUpdateStatus,
  formatAppUpdateCategoryLabel,
  installAppUpdate,
  restorePreviousAppVersion,
  saveAppUpdateSettings,
  type AppUpdateChannel,
  type AppUpdateStatus,
} from '../resources/app-updates-api'
import type { useResourceLibrary } from '../resources/resource-api'
import {
  MCP_COMMAND_SNIPPET,
  PERMISSION_GROUP_OPTIONS,
  STUDY_PERMISSION_GROUPS,
  clearTileCache,
  deleteMigrationBackups,
  fetchAboutInfo,
  fetchPreferences,
  fetchStorageInfo,
  fetchSurfacesPermissions,
  formatStorageBytes,
  readCachedStudyPreferences,
  readCachedSurfacesPermissions,
  savePreferences,
  saveSurfacesPermissions,
  subscribeStudyPreferences,
  subscribeSurfacesPermissions,
  type AboutInfo,
  type StorageInfo,
  type StudyPermissionGroup,
  type StudyPreferences,
  type StudyPreferencesPatch,
  type SurfacesPermissions,
} from '../resources/settings-api'
import type { SettingsTab } from './app-routes'
import type { WorkspaceProperties } from './workspace-contract'

export interface SettingsWorkspaceProperties extends WorkspaceProperties {
  library: ReturnType<typeof useResourceLibrary>
}

export const SETTINGS_TAB_ITEMS: readonly { id: SettingsTab; label: string }[] = [
  { id: 'storage', label: 'Library & storage' },
  { id: 'appearance', label: 'Reading & appearance' },
  { id: 'updates', label: 'Packs & updates' },
  { id: 'devices', label: 'Devices & sharing' },
  { id: 'privacy', label: 'Online & privacy' },
  { id: 'about', label: 'About & licenses' },
]

const THEME_OPTIONS: readonly { label: string; value: ThemePreference }[] = [
  { label: 'System', value: 'system' },
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
]

const PANEL_SIDE_OPTIONS: readonly { label: string; value: PanelSide }[] = [
  { label: 'Right', value: 'right' },
  { label: 'Left', value: 'left' },
]

const DEFAULT_ABOUT: AboutInfo = {
  name: 'Minnex Study',
  version: '0.9.2',
  license: 'AGPL-3.0-or-later',
  notices: '',
}

const UPDATE_CHANNEL_OPTIONS: readonly { label: string; value: AppUpdateChannel }[] = [
  { label: 'Stable', value: 'latest' },
  { label: 'Beta', value: 'beta' },
]

function safeExternalUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim())
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null
  } catch {
    return null
  }
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts: ReactNode[] = []
  const pattern = /\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`/g
  let lastIndex = 0
  let key = 0
  for (const match of text.matchAll(pattern)) {
    const matchIndex = match.index ?? 0
    if (matchIndex > lastIndex) parts.push(text.slice(lastIndex, matchIndex))
    if (match[1] && match[2]) {
      const href = safeExternalUrl(match[2])
      if (href) {
        parts.push(
          <SourcePreviewLink
            key={key++}
            href={href}
            title={match[1]}
            className="rounded-sm text-study-accent-text underline decoration-study-accent/40 underline-offset-2 hover:decoration-study-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
          >
            {match[1]}
          </SourcePreviewLink>,
        )
      } else {
        parts.push(match[1])
      }
    } else if (match[3]) {
      parts.push(
        <code key={key++} className="rounded bg-study-elevated px-1 py-0.5 font-mono text-[0.85em] text-study-ink">
          {match[3]}
        </code>,
      )
    }
    lastIndex = matchIndex + match[0].length
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex))
  return parts
}

function NoticesViewer({ markdown }: { markdown: string }) {
  const blocks = useMemo(() => {
    const lines = markdown.replace(/\r\n/g, '\n').split('\n')
    const nodes: ReactNode[] = []
    let i = 0
    let key = 0
    while (i < lines.length) {
      const line = lines[i].trim()
      if (!line) {
        i += 1
        continue
      }
      if (line.startsWith('# ')) {
        const headingText = line.slice(2).trim()
        if (nodes.length === 0 && /^third-party notices$/i.test(headingText)) {
          i += 1
          continue
        }
        nodes.push(
          <h4 key={key++} className="text-reading text-base font-medium text-study-ink">
            {renderInlineMarkdown(headingText)}
          </h4>,
        )
        i += 1
        continue
      }
      if (line.startsWith('## ')) {
        nodes.push(
          <h5 key={key++} className="pt-2 text-style-section text-study-ink">
            {renderInlineMarkdown(line.slice(3).trim())}
          </h5>,
        )
        i += 1
        continue
      }
      if (line.startsWith('|')) {
        const tableLines: string[] = []
        while (i < lines.length && lines[i].trim().startsWith('|')) {
          tableLines.push(lines[i].trim())
          i += 1
        }
        const splitRow = (row: string) =>
          row
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((cell) => cell.trim())
        const header = splitRow(tableLines[0]).map((cell, ordinal) => ({ id: `hdr-${ordinal}-${cell}`, cell }))
        const bodyRows = tableLines
          .slice(1)
          .filter((row) => !/^\|[\s:|-]+\|$/.test(row))
          .map((row, rowOrdinal) => ({
            id: `row-${rowOrdinal}-${row.slice(0, 24)}`,
            cells: splitRow(row).map((cell, cellOrdinal) => ({ id: `cell-${rowOrdinal}-${cellOrdinal}`, cell })),
          }))
        nodes.push(
          <div key={key++} className="overflow-x-auto rounded-lg inset-ring inset-ring-study-ink/10">
            <table className="w-full border-collapse text-left text-style-meta">
              <thead className="bg-study-elevated text-study-ink">
                <tr>
                  {header.map((item) => (
                    <th key={item.id} className="px-3 py-2 font-medium">
                      {renderInlineMarkdown(item.cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-study-border bg-study-surface text-study-text">
                {bodyRows.map((row) => (
                  <tr key={row.id}>
                    {row.cells.map((item) => (
                      <td key={item.id} className="px-3 py-2 align-top">
                        {renderInlineMarkdown(item.cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        )
        continue
      }
      if (line.startsWith('- ')) {
        const items: { id: string; text: string }[] = []
        while (i < lines.length && lines[i].trim().startsWith('- ')) {
          const text = lines[i].trim().slice(2).trim()
          items.push({ id: `li-${i}-${text.slice(0, 16)}`, text })
          i += 1
        }
        nodes.push(
          <ul key={key++} className="grid list-disc gap-1 pl-5 text-style-meta text-study-text">
            {items.map((item) => (
              <li key={item.id}>{renderInlineMarkdown(item.text)}</li>
            ))}
          </ul>,
        )
        continue
      }
      if (line.startsWith('>')) {
        const quoteLines: string[] = []
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
          i += 1
        }
        nodes.push(
          <blockquote
            key={key++}
            className="grid gap-1.5 border-l-2 panel-divider pl-3 text-style-meta whitespace-pre-wrap text-study-muted"
          >
            {quoteLines.join('\n')}
          </blockquote>,
        )
        continue
      }
      const paraLines: string[] = []
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith('#') &&
        !lines[i].trim().startsWith('|') &&
        !lines[i].trim().startsWith('- ') &&
        !lines[i].trim().startsWith('>')
      ) {
        paraLines.push(lines[i].trim())
        i += 1
      }
      nodes.push(
        <p key={key++} className="text-style-meta text-pretty text-study-text">
          {renderInlineMarkdown(paraLines.join(' '))}
        </p>,
      )
    }
    return nodes
  }, [markdown])

  if (!markdown.trim()) {
    return <p className="text-style-meta text-study-muted">Third-party notices are included in THIRD-PARTY-NOTICES.md.</p>
  }

  return <div className="grid gap-3">{blocks}</div>
}

function DevicesSharingPanel({ active }: { active: boolean }) {
  const [status, setStatus] = useState<NetworkStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadedOnce, setLoadedOnce] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)

  const [computerNameDraft, setComputerNameDraft] = useState('')
  const [inviteUsageMode, setInviteUsageMode] = useState<'single_use' | 'multi_device_window'>('single_use')
  const [selectedAddress, setSelectedAddress] = useState('')
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [copiedLink, setCopiedLink] = useState(false)
  const copiedTimerRef = useRef<number | null>(null)

  const [editingDeviceId, setEditingDeviceId] = useState<string | null>(null)
  const [editingDeviceDraft, setEditingDeviceDraft] = useState('')
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null)

  const loadStatus = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError(null)
    try {
      const next = await fetchNetworkStatus({ signal })
      setStatus(next)
      setComputerNameDraft(next.computerName)
      setLoadedOnce(true)
    } catch (err) {
      if (signal?.aborted) return
      setError(err instanceof Error ? err.message : 'Could not check device sharing status.')
      setLoadedOnce(true)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    void loadStatus(controller.signal)
    return () => controller.abort()
  }, [active, loadStatus])

  const activePairing = status?.activePairing ?? null
  const remainingSeconds = remainingPairingSeconds(activePairing?.expiresAt, nowMs)
  const pairingActive = Boolean(activePairing && remainingSeconds > 0)

  // Live 1-second countdown ticker while a pairing window is open.
  useEffect(() => {
    if (!active || !activePairing) return
    setNowMs(Date.now())
    if (remainingPairingSeconds(activePairing.expiresAt) <= 0) return
    const interval = window.setInterval(() => {
      const tick = Date.now()
      setNowMs(tick)
      if (remainingPairingSeconds(activePairing.expiresAt, tick) <= 0) {
        window.clearInterval(interval)
      }
    }, 1_000)
    return () => window.clearInterval(interval)
  }, [active, activePairing])

  useEffect(() => () => {
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
  }, [])

  const pairingOptions = useMemo<readonly PairingAddressOption[]>(() => {
    if (!activePairing || !pairingActive) return []
    if (activePairing.addresses.length > 0) return activePairing.addresses
    return [
      {
        address: activePairing.gatewayUrl || 'local',
        kind: 'lan',
        label: 'Local Wi-Fi',
        isTailscale: false,
        gatewayUrl: activePairing.gatewayUrl,
        pairUrl: activePairing.pairUrl,
        studyPairUrl: activePairing.studyPairUrl,
        qrSvg: activePairing.qrSvg,
      },
    ]
  }, [activePairing, pairingActive])

  const activeOption = useMemo(() => {
    if (pairingOptions.length === 0) return null
    return pairingOptions.find((item) => item.address === selectedAddress) ?? pairingOptions[0]
  }, [pairingOptions, selectedAddress])

  const handleSaveComputerName = async (event: FormEvent) => {
    event.preventDefault()
    if (!status || busyAction) return
    const trimmed = computerNameDraft.trim()
    if (!trimmed || trimmed === status.computerName) return
    setBusyAction('computer-name')
    setError(null)
    try {
      const saved = await updateComputerName(trimmed)
      setStatus((current) => (current ? { ...current, computerName: saved.computerName } : current))
      setComputerNameDraft(saved.computerName)
      showToast({ message: 'Computer name saved' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save computer name.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleToggleSetting = async (patch: { enabled?: boolean; allowEdits?: boolean; tailscaleOnly?: boolean }) => {
    if (!status || busyAction) return
    setBusyAction('settings')
    setError(null)
    try {
      await updateNetworkSettings(patch)
      await loadStatus()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update sharing settings.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleCreatePairing = async (modeOverride?: 'single_use' | 'multi_device_window') => {
    if (busyAction) return
    setBusyAction('pair-create')
    setError(null)
    try {
      const mode = modeOverride ?? inviteUsageMode
      const session = await createPairingSession({ usageMode: mode })
      setNowMs(Date.now())
      setSelectedAddress(session.addresses[0]?.address ?? '')
      setStatus((current) =>
        current
          ? {
              ...current,
              enabled: true,
              activePairing: session,
            }
          : current,
      )
      await loadStatus()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create pairing QR code.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleClosePairing = async () => {
    if (busyAction) return
    setBusyAction('pair-close')
    setError(null)
    try {
      if (activePairing?.inviteId) {
        await closePairingInvite(activePairing.inviteId)
      } else {
        await closePairingSession()
      }
      setStatus((current) => (current ? { ...current, activePairing: null } : current))
      showToast({ message: 'Pairing window closed' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not close pairing window.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleCopyLink = async (url: string) => {
    if (!url) return
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url)
      }
      setCopiedLink(true)
      showToast({ message: 'Pairing link copied' })
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = window.setTimeout(() => setCopiedLink(false), 2_000)
    } catch {
      setError('Could not copy link automatically. Select and copy the link shown above.')
    }
  }

  const handleRenameDevice = async (event: FormEvent, deviceId: string) => {
    event.preventDefault()
    if (busyAction) return
    const trimmed = editingDeviceDraft.trim()
    if (!trimmed) {
      setError('Enter a device name.')
      return
    }
    setBusyAction(`rename:${deviceId}`)
    setError(null)
    try {
      const updated = await renamePairedDevice(deviceId, trimmed)
      setStatus((current) =>
        current
          ? {
              ...current,
              devices: current.devices.map((device) => (device.id === deviceId ? { ...device, label: updated.label } : device)),
            }
          : current,
      )
      setEditingDeviceId(null)
      setEditingDeviceDraft('')
      showToast({ message: 'Device renamed' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename device.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleRevokeDevice = async (deviceId: string) => {
    if (busyAction) return
    setBusyAction(`revoke:${deviceId}`)
    setError(null)
    try {
      await revokePairedDevice(deviceId)
      setStatus((current) =>
        current
          ? {
              ...current,
              devices: current.devices.filter((device) => device.id !== deviceId),
            }
          : current,
      )
      setConfirmRevokeId(null)
      showToast({ message: 'Device access revoked' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not revoke device access.')
    } finally {
      setBusyAction(null)
    }
  }

  const header = (
    <div className="grid gap-1">
      <h2 className="text-reading text-[1.25rem] leading-[1.2] font-medium text-study-ink">
        Devices &amp; sharing
      </h2>
      <p className="text-style-meta text-pretty">
        Open your Study library from paired phones, tablets, and browsers on your local network or Tailscale.
      </p>
    </div>
  )

  if (!loadedOnce && loading) {
    return (
      <div className="grid gap-4">
        {header}
        <div className="rounded-xl bg-study-surface px-4 py-4 inset-ring inset-ring-study-ink/10">
          <p className="text-style-body text-study-muted">Checking device sharing status&hellip;</p>
        </div>
      </div>
    )
  }

  if (status?.remoteViewer) {
    return (
      <div className="grid gap-4" data-testid="devices-remote-viewer-notice">
        {header}
        <div className="grid gap-2 rounded-xl bg-study-surface p-5 inset-ring inset-ring-study-ink/10">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-style-section text-study-ink">Viewing from a paired device</p>
            {status.computerName ? <Badge tone="neutral">{status.computerName}</Badge> : null}
          </div>
          <p className="text-style-body text-pretty text-study-muted">
            You are viewing Study from a paired device. Sharing settings and paired devices are managed on the host
            computer.
          </p>
        </div>
      </div>
    )
  }

  if (!status || !status.available) {
    return (
      <div className="grid gap-4" data-testid="devices-node-offline">
        {header}
        <div className="grid gap-3.5 rounded-xl bg-study-surface p-5 inset-ring inset-ring-study-ink/10">
          <div className="grid gap-1">
            <p className="text-style-section text-study-ink">Minnex Node is not running on this computer</p>
            <p className="text-style-body text-pretty text-study-muted">
              Minnex Node handles encrypted LAN and Tailscale pairing as well as single sign-on across Minnex apps.
              Start Minnex Node on this computer to connect phones, tablets, or other browsers.
            </p>
          </div>
          {error ? (
            <p role="alert" className="text-style-meta text-study-danger-text">
              {error}
            </p>
          ) : null}
          <div>
            <Button tone="secondary" size="compact" disabled={loading} onClick={() => void loadStatus()}>
              <ArrowPathIcon
                aria-hidden="true"
                className={mergeClassNames('size-3.5 fill-current', loading && 'animate-spin')}
              />
              {loading ? 'Checking\u2026' : 'Check again'}
            </Button>
          </div>
        </div>
      </div>
    )
  }

  const tailscaleSupported = hasTailscaleSupport(status)
  const tailscaleActive =
    status.tailscaleEnabled ||
    status.tlsMode.toLowerCase() === 'tailscale' ||
    status.addresses.some((item) => item.isTailscale)
  const qrDataUrl = pairingActive
    ? toSafeSvgDataUrl(activeOption?.qrSvg || activePairing?.qrSvg)
    : null
  const activeStudyUrl = pairingActive
    ? activeOption?.studyPairUrl || activePairing?.studyPairUrl || ''
    : ''
  const nameUnchanged = computerNameDraft.trim() === status.computerName
  const transportSecurityLine = formatTransportSecurityLine(status)

  return (
    <div className="grid gap-3.5">
      {header}

      {/* This computer + network access */}
      <div className="divide-y divide-study-border overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
        <form onSubmit={(event) => void handleSaveComputerName(event)} className="grid gap-2 px-4 py-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <label htmlFor="settings-computer-name" className="text-style-body font-medium text-study-ink">
              This computer
            </label>
            <p className="text-style-meta text-pretty">
              Shown when pairing phones, tablets, and browsers with this library.
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              id="settings-computer-name"
              type="text"
              maxLength={120}
              value={computerNameDraft}
              onChange={(event) => setComputerNameDraft(event.target.value)}
              disabled={busyAction !== null}
              placeholder="This computer"
              className="min-h-8 min-w-0 flex-1 rounded-lg bg-study-base px-3 py-1 text-style-body text-study-ink inset-ring inset-ring-study-ink/15 placeholder:text-study-dim focus:outline-2 focus:outline-study-accent"
            />
            <Button
              type="submit"
              tone="secondary"
              size="compact"
              disabled={busyAction !== null || !computerNameDraft.trim() || nameUnchanged}
            >
              {busyAction === 'computer-name' ? 'Saving\u2026' : 'Save'}
            </Button>
          </div>
          {status.addresses.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {status.addresses.map((item) => (
                <Chip key={`${item.kind}:${item.address}`}>
                  <span>{item.address}</span>
                  <span className="text-study-faint">&middot; {item.label}</span>
                </Chip>
              ))}
            </div>
          ) : null}
          {transportSecurityLine ? (
            <p data-testid="node-transport-security" className="text-style-meta text-pretty text-study-muted">
              Connection security: <span className="font-mono text-xs text-study-text">{transportSecurityLine}</span>
            </p>
          ) : null}
        </form>

        <div className="px-4 py-2.5">
          <Toggle
            name="allowNetworkAccess"
            label="Allow access from other devices"
            description={
              status.enabled
                ? 'Paired phones, tablets, and browsers can open Study over HTTPS on your local network or Tailscale.'
                : 'Off by default. No network ports are opened until you turn this on.'
            }
            checked={status.enabled}
            className={busyAction !== null ? 'pointer-events-none opacity-65' : undefined}
            onChange={(checked) => void handleToggleSetting({ enabled: checked })}
          />
        </div>

        <div className="px-4 py-2.5">
          <Toggle
            name="allowRemoteEdits"
            label="Allow edits from paired devices"
            description="Off by default. When enabled, newly paired devices can save reading state and notes."
            checked={status.allowEdits}
            className={busyAction !== null ? 'pointer-events-none opacity-65' : undefined}
            onChange={(checked) => void handleToggleSetting({ allowEdits: checked })}
          />
        </div>

        {tailscaleSupported ? (
          <div className="grid gap-1 px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-style-meta font-medium text-study-ink">Tailscale</span>
              <Badge tone={tailscaleActive ? 'success' : 'neutral'}>
                {tailscaleActive ? 'Tailscale connected' : 'Tailscale available'}
              </Badge>
            </div>
            <Toggle
              name="tailscaleOnly"
              label="Tailscale only"
              description="Restrict paired access to your Tailscale network instead of local Wi-Fi."
              checked={status.tailscaleOnly}
              className={busyAction !== null ? 'pointer-events-none opacity-65' : undefined}
              onChange={(checked) => void handleToggleSetting({ tailscaleOnly: checked })}
            />
          </div>
        ) : null}
      </div>

      {/* Pair a phone, tablet, or browser */}
      <div className="grid gap-2">
        <h3 className="text-reading text-[1.125rem] leading-[1.2] font-medium text-study-ink">
          Pair a phone, tablet, or browser
        </h3>

        <div className="overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
          {pairingActive && activePairing ? (
            <div className="flex flex-col gap-4 p-3.5 sm:flex-row sm:items-start sm:p-4" data-testid="devices-active-pairing">
              {qrDataUrl ? (
                <div className="size-36 shrink-0 overflow-hidden rounded-xl bg-[#ffffff] p-2 inset-ring inset-ring-study-ink/12">
                  <img
                    src={qrDataUrl}
                    alt={`Pairing QR code for ${status.computerName || 'this computer'}`}
                    className="block size-full"
                  />
                </div>
              ) : null}

              <div className="grid min-w-0 flex-1 gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-style-body font-medium text-study-ink">Scan QR code or open link</p>
                    <Badge tone="neutral" data-testid="pairing-usage-mode">
                      {activePairing.usageMode === 'multi_device_window'
                        ? 'Multiple devices until closed'
                        : 'One device'}
                    </Badge>
                    {pairingOptions.length > 1 ? (
                      <fieldset
                        aria-label="Pairing address"
                        className="m-0 flex flex-wrap gap-1.5 border-0 p-0"
                        data-testid="pairing-address-switcher"
                      >
                        {pairingOptions.map((option) => {
                          const selected = option.address === activeOption?.address
                          return (
                            <button
                              key={`${option.kind}:${option.address}`}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => setSelectedAddress(option.address)}
                              className={mergeClassNames(
                                'min-h-7 rounded-full px-2.5 py-0.5 text-style-meta font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent',
                                selected
                                  ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/25'
                                  : 'bg-study-elevated text-study-muted inset-ring inset-ring-study-ink/10 hover:text-study-ink',
                              )}
                            >
                              {option.label}
                            </button>
                          )
                        })}
                      </fieldset>
                    ) : null}
                  </div>
                  <Badge tone="accent" data-testid="pairing-countdown">
                    <span className="tabular-nums">Expires in {formatCountdown(remainingSeconds)}</span>
                  </Badge>
                </div>

                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <span className="text-style-meta text-study-faint">Manual code</span>
                  <p
                    data-testid="pairing-code"
                    className="font-mono text-base font-semibold tracking-[0.14em] tabular-nums text-study-ink select-all"
                  >
                    {activePairing.formattedCode}
                  </p>
                </div>

                {activeStudyUrl ? (
                  <div className="grid gap-1">
                    <span className="text-style-meta text-study-faint">Study pairing link</span>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <p
                        data-testid="pairing-study-url"
                        className="min-w-0 flex-1 rounded-lg bg-study-base px-2.5 py-1.5 font-mono text-xs break-all text-study-text inset-ring inset-ring-study-ink/10 select-all"
                      >
                        {activeStudyUrl}
                      </p>
                      <Button
                        tone="primary"
                        size="compact"
                        className="shrink-0"
                        onClick={() => void handleCopyLink(activeStudyUrl)}
                      >
                        {copiedLink ? (
                          <CheckIcon aria-hidden="true" className="size-3.5 fill-current" />
                        ) : (
                          <ClipboardDocumentIcon aria-hidden="true" className="size-3.5 fill-current" />
                        )}
                        {copiedLink ? 'Copied' : 'Copy link'}
                      </Button>
                    </div>
                  </div>
                ) : null}

                <p className="text-style-meta text-pretty text-study-muted">
                  {activePairing.usageMode === 'multi_device_window'
                    ? 'Multiple devices can join until you close this code.'
                    : 'Closes automatically after one device joins.'}
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    tone="secondary"
                    size="compact"
                    disabled={busyAction !== null}
                    onClick={() => void handleClosePairing()}
                  >
                    {busyAction === 'pair-close'
                      ? 'Closing\u2026'
                      : activePairing.usageMode === 'multi_device_window'
                        ? 'Close pairing window'
                        : 'Close invite'}
                  </Button>
                  <Button
                    tone="ghost"
                    size="compact"
                    disabled={busyAction !== null}
                    onClick={() => void handleCreatePairing(activePairing.usageMode)}
                  >
                    {busyAction === 'pair-create' ? 'Refreshing\u2026' : 'New code'}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid gap-3 px-4 py-3.5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="grid gap-0.5">
                  <p className="text-style-body font-medium text-study-ink">Connect another device</p>
                  <p className="text-style-meta text-pretty">
                    Create a temporary HTTPS QR code and 10-minute access link scoped to Minnex Study.
                  </p>
                </div>
                <Button
                  tone="primary"
                  size="compact"
                  className="shrink-0"
                  disabled={busyAction !== null}
                  onClick={() => void handleCreatePairing()}
                >
                  {busyAction === 'pair-create' ? 'Creating\u2026' : 'Create pairing QR code'}
                </Button>
              </div>
              <fieldset
                aria-label="Invite mode"
                data-testid="pairing-usage-mode-selector"
                className="m-0 flex flex-wrap gap-2 border-0 p-0"
              >
                <button
                  type="button"
                  aria-pressed={inviteUsageMode === 'single_use'}
                  onClick={() => setInviteUsageMode('single_use')}
                  className={mergeClassNames(
                    'min-h-8 rounded-lg px-3 py-1 text-style-meta font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent',
                    inviteUsageMode === 'single_use'
                      ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/25'
                      : 'bg-study-elevated text-study-muted inset-ring inset-ring-study-ink/10 hover:text-study-ink',
                  )}
                >
                  One device
                </button>
                <button
                  type="button"
                  aria-pressed={inviteUsageMode === 'multi_device_window'}
                  onClick={() => setInviteUsageMode('multi_device_window')}
                  className={mergeClassNames(
                    'min-h-8 rounded-lg px-3 py-1 text-style-meta font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent',
                    inviteUsageMode === 'multi_device_window'
                      ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/25'
                      : 'bg-study-elevated text-study-muted inset-ring inset-ring-study-ink/10 hover:text-study-ink',
                  )}
                >
                  Multiple devices until closed
                </button>
              </fieldset>
            </div>
          )}
        </div>
      </div>

      {/* Paired devices */}
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-reading text-[1.125rem] leading-[1.2] font-medium text-study-ink">
            Paired devices
          </h3>
          {status.devices.length > 0 ? (
            <span className="text-style-meta tabular-nums text-study-faint">
              {status.devices.length} {status.devices.length === 1 ? 'device' : 'devices'}
            </span>
          ) : null}
        </div>

        <div className="divide-y divide-study-border overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
          {status.devices.length === 0 ? (
            <p className="px-4 py-3.5 text-style-body text-study-muted">
              No phones, tablets, or browsers are paired with this computer yet.
            </p>
          ) : (
            status.devices.map((device) => {
              const isEditing = editingDeviceId === device.id
              const isConfirmingRevoke = confirmRevokeId === device.id
              const savingRename = busyAction === `rename:${device.id}`
              const revoking = busyAction === `revoke:${device.id}`
              return (
                <div
                  key={device.id}
                  className="flex flex-col gap-2.5 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="grid min-w-0 flex-1 gap-1">
                    {isEditing ? (
                      <form
                        onSubmit={(event) => void handleRenameDevice(event, device.id)}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <input
                          type="text"
                          maxLength={64}
                          aria-label="Device name"
                          value={editingDeviceDraft}
                          onChange={(event) => setEditingDeviceDraft(event.target.value)}
                          disabled={savingRename}
                          className="min-h-8 min-w-0 flex-1 rounded-lg bg-study-base px-2.5 py-1 text-style-body text-study-ink inset-ring inset-ring-study-ink/15 focus:outline-2 focus:outline-study-accent sm:max-w-64"
                        />
                        <Button type="submit" tone="primary" size="compact" disabled={savingRename}>
                          {savingRename ? 'Saving\u2026' : 'Save'}
                        </Button>
                        <Button
                          tone="secondary"
                          size="compact"
                          disabled={savingRename}
                          onClick={() => {
                            setEditingDeviceId(null)
                            setEditingDeviceDraft('')
                          }}
                        >
                          Cancel
                        </Button>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-style-body font-medium text-study-ink">{device.label}</span>
                        <Chip>{deviceKindLabel(device.kind)}</Chip>
                      </div>
                    )}
                    <p className="text-style-meta text-pretty">
                      Paired {formatDeviceTimestamp(device.createdAt)} &middot; Last seen{' '}
                      {formatDeviceTimestamp(device.lastActiveAt)}
                    </p>
                  </div>

                  {!isEditing ? (
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {isConfirmingRevoke ? (
                        <>
                          <Button
                            tone="secondary"
                            size="compact"
                            disabled={revoking}
                            onClick={() => setConfirmRevokeId(null)}
                          >
                            Cancel
                          </Button>
                          <Button
                            tone="primary"
                            size="compact"
                            disabled={revoking}
                            onClick={() => void handleRevokeDevice(device.id)}
                          >
                            {revoking ? 'Revoking\u2026' : 'Confirm revoke'}
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            tone="secondary"
                            size="compact"
                            disabled={busyAction !== null}
                            onClick={() => {
                              setConfirmRevokeId(null)
                              setEditingDeviceId(device.id)
                              setEditingDeviceDraft(device.label)
                            }}
                          >
                            Rename
                          </Button>
                          <Button
                            tone="ghost"
                            size="compact"
                            disabled={busyAction !== null}
                            className="text-study-danger-text hover:bg-study-danger/10"
                            onClick={() => {
                              setEditingDeviceId(null)
                              setConfirmRevokeId(device.id)
                            }}
                          >
                            Revoke
                          </Button>
                        </>
                      )}
                    </div>
                  ) : null}
                </div>
              )
            })
          )}
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-style-meta text-study-danger-text">
          {error}
        </p>
      ) : null}
    </div>
  )
}

function StudyBrandMark() {
  return (
    <span
      aria-hidden="true"
      className="grid size-11 shrink-0 place-items-center rounded-xl bg-study-elevated inset-ring inset-ring-study-ink/10"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none">
        <path
          d="M12 6.4 V19.2 M12 6.4 C14.2 4.6 18 4.2 22 5 V12.2 M12 6.4 C9.8 4.6 6 4.2 2 5 V17.8 C6 17 9.8 17.4 12 19.2 C13.4 17.9 14.9 17.4 16.2 17.4"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-study-ink"
        />
        <circle cx="20.75" cy="17.25" r="2.2" className="fill-study-accent" />
      </svg>
    </span>
  )
}

export function SettingsWorkspace({ library, onNavigate, route }: SettingsWorkspaceProperties) {
  const shell = useShell()
  const phoneChrome = shellLayoutFlags(useShellLayoutMode()).usesPhoneChrome
  const activeTab: SettingsTab = route.settingsTab ?? 'storage'
  const tabButtons = useRef<Partial<Record<SettingsTab, HTMLButtonElement | null>>>({})

  // Reading & appearance stores
  const { preference: themePreference, setPreference: setThemePreference } = useThemePreference()
  const [scale] = useTextScale()
  const [panelSide, setPanelSide] = usePanelSide()

  // Storage info
  const [storage, setStorage] = useState<StorageInfo | null>(null)
  const [storageLoading, setStorageLoading] = useState(true)
  const [storageError, setStorageError] = useState<string | null>(null)
  const [confirmClearCache, setConfirmClearCache] = useState(false)
  const [clearingCache, setClearingCache] = useState(false)
  const [cacheMessage, setCacheMessage] = useState<string | null>(null)
  const [deletingBackups, setDeletingBackups] = useState(false)
  const [backupMessage, setBackupMessage] = useState<string | null>(null)

  // Preferences
  const [prefs, setPrefs] = useState<StudyPreferences>(() => readCachedStudyPreferences())
  const [prefsLoading, setPrefsLoading] = useState(true)
  const [prefsError, setPrefsError] = useState<string | null>(null)

  // Agent and MCP access permissions
  const [surfacesPerms, setSurfacesPerms] = useState<SurfacesPermissions>(() => readCachedSurfacesPermissions())
  const [surfacesError, setSurfacesError] = useState<string | null>(null)
  const [copiedMcpCommand, setCopiedMcpCommand] = useState(false)
  const copiedMcpTimerRef = useRef<number | null>(null)

  // Application updates (hybrid-PQC 5-category + .prev rollback)
  const [appUpdates, setAppUpdates] = useState<AppUpdateStatus | null>(null)
  const [appUpdatesBusy, setAppUpdatesBusy] = useState<string | null>(null)
  const [appUpdatesMessage, setAppUpdatesMessage] = useState<string | null>(null)
  const [appUpdatesError, setAppUpdatesError] = useState<string | null>(null)
  const [copiedManualCmd, setCopiedManualCmd] = useState(false)

  // Manual pack update check
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [updateStatus, setUpdateStatus] = useState<string | null>(null)

  // About & notices
  const [about, setAbout] = useState<AboutInfo>(DEFAULT_ABOUT)
  const [aboutError, setAboutError] = useState<string | null>(null)

  const loadStorage = useCallback(async (signal?: AbortSignal) => {
    setStorageLoading(true)
    try {
      const info = await fetchStorageInfo({ signal })
      setStorage(info)
      setStorageError(null)
    } catch (error) {
      if (signal?.aborted) return
      setStorageError(error instanceof Error ? error.message : 'Could not load storage details.')
    } finally {
      if (!signal?.aborted) setStorageLoading(false)
    }
  }, [])

  useEffect(() => {
    const unsubscribe = subscribeStudyPreferences(setPrefs)
    const unsubscribeSurfaces = subscribeSurfacesPermissions(setSurfacesPerms)
    const controller = new AbortController()
    void loadStorage(controller.signal)
    fetchPreferences({ signal: controller.signal })
      .then((result) => {
        setPrefs(result.preferences)
        setPrefsError(null)
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setPrefsError(error instanceof Error ? error.message : 'Could not load preferences.')
      })
      .finally(() => {
        if (!controller.signal.aborted) setPrefsLoading(false)
      })
    fetchSurfacesPermissions({ signal: controller.signal })
      .then((perms) => {
        setSurfacesPerms(perms)
        setSurfacesError(null)
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setSurfacesError(error instanceof Error ? error.message : 'Could not load agent and MCP access settings.')
      })
    fetchAboutInfo({ signal: controller.signal })
      .then((info) => {
        setAbout(info)
        setAboutError(null)
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setAboutError(error instanceof Error ? error.message : 'Could not load notices.')
      })
    fetchAppUpdateStatus({ signal: controller.signal })
      .then((info) => {
        setAppUpdates(info)
        setAppUpdatesError(null)
      })
      .catch(() => undefined)
    return () => {
      unsubscribe()
      unsubscribeSurfaces()
      controller.abort()
      if (copiedMcpTimerRef.current !== null) window.clearTimeout(copiedMcpTimerRef.current)
    }
  }, [loadStorage])

  const selectTab = (tab: SettingsTab) => {
    if (tab === activeTab) return
    onNavigate({ view: 'settings', settingsTab: tab === 'storage' ? undefined : tab }, { mode: 'replace' })
  }

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = SETTINGS_TAB_ITEMS.length
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % count
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + count) % count
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = count - 1
    if (nextIndex === null) return
    event.preventDefault()
    const nextTab = SETTINGS_TAB_ITEMS[nextIndex].id
    selectTab(nextTab)
    tabButtons.current[nextTab]?.focus()
  }

  const updatePref = async (patch: StudyPreferencesPatch) => {
    const previous = prefs
    const optimistic: StudyPreferences = { ...prefs, ...patch }
    setPrefs(optimistic)
    setPrefsError(null)
    try {
      const saved = await savePreferences(patch)
      setPrefs(saved)
    } catch (error) {
      setPrefs(previous)
      setPrefsError(error instanceof Error ? error.message : 'Could not save setting.')
    }
  }

  const toggleMcpPermission = async (group: StudyPermissionGroup, enabled: boolean) => {
    const previous = surfacesPerms
    const currentSet = new Set<StudyPermissionGroup>(surfacesPerms.mcpPermissions)
    if (enabled) currentSet.add(group)
    else currentSet.delete(group)
    const nextGroups = STUDY_PERMISSION_GROUPS.filter((candidate) => currentSet.has(candidate))
    const optimistic: SurfacesPermissions = { ...surfacesPerms, mcpPermissions: nextGroups }
    setSurfacesPerms(optimistic)
    setSurfacesError(null)
    try {
      const saved = await saveSurfacesPermissions({ mcpPermissions: nextGroups })
      setSurfacesPerms(saved)
    } catch (error) {
      setSurfacesPerms(previous)
      setSurfacesError(error instanceof Error ? error.message : 'Could not save agent and MCP access setting.')
    }
  }

  const handleCopyMcpCommand = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(MCP_COMMAND_SNIPPET)
      }
      setCopiedMcpCommand(true)
      showToast({ message: 'MCP command copied' })
      if (copiedMcpTimerRef.current !== null) window.clearTimeout(copiedMcpTimerRef.current)
      copiedMcpTimerRef.current = window.setTimeout(() => setCopiedMcpCommand(false), 2_000)
    } catch {
      setSurfacesError('Could not copy automatically. Select and copy the command shown above.')
    }
  }

  const handleClearTileCache = async () => {
    setClearingCache(true)
    setCacheMessage(null)
    try {
      const { clearedBytes } = await clearTileCache()
      setConfirmClearCache(false)
      const message =
        clearedBytes > 0
          ? `Cleared ${formatStorageBytes(clearedBytes)} of cached map tiles.`
          : 'Map tile cache was already empty.'
      setCacheMessage(message)
      showToast({ message })
      await loadStorage()
    } catch (error) {
      setCacheMessage(error instanceof Error ? error.message : 'Could not clear the map tile cache.')
    } finally {
      setClearingCache(false)
    }
  }

  const handleDeleteMigrationBackups = async () => {
    if (deletingBackups) return
    setDeletingBackups(true)
    setBackupMessage(null)
    try {
      const result = await deleteMigrationBackups()
      const message =
        result.freedBytes > 0
          ? `Deleted ${result.deleted.length} old migration ${result.deleted.length === 1 ? 'backup' : 'backups'} (${formatStorageBytes(result.freedBytes)} freed).`
          : 'No old migration backups to delete.'
      setBackupMessage(message)
      showToast({ message })
      await loadStorage()
    } catch (error) {
      setBackupMessage(error instanceof Error ? error.message : 'Could not delete old migration backups.')
    } finally {
      setDeletingBackups(false)
    }
  }

  const handleAppUpdateSettings = async (patch: { enabled?: boolean; channel?: AppUpdateChannel }) => {
    if (appUpdatesBusy) return
    setAppUpdatesBusy('settings')
    setAppUpdatesError(null)
    try {
      const next = await saveAppUpdateSettings(patch)
      setAppUpdates(next)
    } catch (error) {
      setAppUpdatesError(error instanceof Error ? error.message : 'Could not save app update settings.')
    } finally {
      setAppUpdatesBusy(null)
    }
  }

  const handleCheckAppUpdates = async () => {
    if (appUpdatesBusy) return
    if (prefs.offlineOnly) {
      setAppUpdatesMessage('Offline-only mode is on. Turn it off in Online & privacy to check for updates.')
      return
    }
    setAppUpdatesBusy('check')
    setAppUpdatesError(null)
    setAppUpdatesMessage(null)
    try {
      const next = await checkForAppUpdates()
      setAppUpdates(next)
      if (next.lastError) {
        setAppUpdatesError(next.lastError)
      } else if (next.plan?.action === 'update_available') {
        setAppUpdatesMessage(
          `${formatAppUpdateCategoryLabel(next.plan.effectiveCategory)} ${next.plan.targetVersion} is available.`,
        )
      } else if (next.plan?.action === 'deferred_for_host') {
        setAppUpdatesMessage(next.plan.message)
      } else if (next.plan?.action === 'suppressed_rolled_back') {
        setAppUpdatesMessage(
          `Update ${next.plan.rolledBackVersion} was previously rolled back and will be skipped until a newer release ships.`,
        )
      } else {
        setAppUpdatesMessage(`Minnex Study ${next.currentVersion} is up to date.`)
      }
    } catch (error) {
      setAppUpdatesError(error instanceof Error ? error.message : 'Could not check for application updates.')
    } finally {
      setAppUpdatesBusy(null)
    }
  }

  const handleInstallAppUpdate = async () => {
    if (appUpdatesBusy) return
    setAppUpdatesBusy('install')
    setAppUpdatesError(null)
    try {
      const result = await installAppUpdate()
      if (result.manual && result.downloadUrl) {
        window.open(result.downloadUrl, '_blank', 'noopener,noreferrer')
        setAppUpdatesMessage(result.manualReason ?? 'Opened the download page for the latest installer.')
      } else if (result.installed) {
        setAppUpdatesMessage('Restarting Minnex Study to finish updating.')
      }
    } catch (error) {
      setAppUpdatesError(error instanceof Error ? error.message : 'Could not start update installation.')
    } finally {
      setAppUpdatesBusy(null)
    }
  }

  const handleRestorePreviousVersion = async () => {
    if (appUpdatesBusy) return
    setAppUpdatesBusy('restore')
    setAppUpdatesError(null)
    try {
      await restorePreviousAppVersion()
      setAppUpdatesMessage('Restoring previous version and restarting Minnex Study.')
    } catch (error) {
      setAppUpdatesError(error instanceof Error ? error.message : 'Could not restore previous version.')
    } finally {
      setAppUpdatesBusy(null)
    }
  }

  const handleCopyManualCommand = async (command: string) => {
    try {
      await navigator.clipboard?.writeText(command)
      setCopiedManualCmd(true)
      showToast({ message: 'Upgrade command copied' })
      window.setTimeout(() => setCopiedManualCmd(false), 2_000)
    } catch {
      setAppUpdatesError('Select and copy the package upgrade command shown above.')
    }
  }

  const installedDownloadables = useMemo(
    () =>
      library.entries.filter(
        (entry) =>
          entry.resource.delivery === 'download' &&
          (entry.state.status === 'installed' || entry.state.status === 'update-available') &&
          entry.state.activeVersion !== null,
      ),
    [library.entries],
  )

  const updatesReadyCount = useMemo(
    () => installedDownloadables.filter((entry) => entry.state.status === 'update-available').length,
    [installedDownloadables],
  )

  const handleCheckForUpdates = async () => {
    if (checkingUpdates) return
    if (prefs.offlineOnly) {
      setUpdateStatus('Offline-only mode is on. Turn it off in Online & privacy to check for updates.')
      return
    }
    if (!shell.online) {
      setUpdateStatus('You appear to be offline. Reconnect to check for pack updates.')
      return
    }
    const checkable = installedDownloadables.filter((entry) => entry.state.status === 'installed')
    if (checkable.length === 0) {
      await library.refresh()
      setUpdateStatus(
        updatesReadyCount > 0
          ? `${updatesReadyCount} ${updatesReadyCount === 1 ? 'update is' : 'updates are'} ready in Library.`
          : 'No offline packs installed to check yet.',
      )
      return
    }
    setCheckingUpdates(true)
    setUpdateStatus(null)
    let found = updatesReadyCount
    let failed = 0
    for (const entry of checkable) {
      try {
        const result = await library.runAction(entry.resource.id, 'compare-update')
        if (result.payload.updateComparison?.available) found += 1
      } catch {
        failed += 1
      }
    }
    await library.refresh()
    setCheckingUpdates(false)
    if (found > 0) {
      const message = `${found} ${found === 1 ? 'update is' : 'updates are'} ready in Library.`
      setUpdateStatus(message)
      showToast({
        message,
        action: { label: 'Open Library', onAct: () => shell.navigate('library') },
      })
    } else if (failed > 0) {
      const message = `${failed === 1 ? 'One pack' : `${failed} packs`} could not be checked right now. Try again later.`
      setUpdateStatus(message)
    } else {
      const message = `Checked ${checkable.length} ${checkable.length === 1 ? 'pack' : 'packs'} \u2014 everything is up to date.`
      setUpdateStatus(message)
      showToast({ message: 'Everything is up to date' })
    }
  }

  return (
    <ApplicationShell>
      <div data-screen="settings" className="mx-auto w-full max-w-[58rem] px-4 py-6 pb-16 sm:px-7 sm:py-8">
        <header className="grid gap-1.5 pb-5">
          <h1
            className={mergeClassNames(
              'text-reading text-[2rem] leading-[1.15] font-medium tracking-[-0.015em] text-study-ink',
              phoneChrome && 'sr-only',
            )}
          >
            Settings
          </h1>
          <p className="text-style-body text-pretty text-study-muted">
            Storage, reading appearance, pack updates, devices &amp; sharing, privacy, and licenses for this device.
          </p>
        </header>

        <div
          role="tablist"
          aria-label="Settings sections"
          className="mb-6 flex w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-full bg-study-surface p-1 inset-ring inset-ring-study-ink/12 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:w-fit md:max-w-full md:flex-wrap md:rounded-2xl xl:rounded-full"
        >
          {SETTINGS_TAB_ITEMS.map((tab, index) => {
            const selected = tab.id === activeTab
            return (
              <button
                key={tab.id}
                ref={(node) => {
                  tabButtons.current[tab.id] = node
                }}
                id={`settings-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`settings-panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => selectTab(tab.id)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
                className={mergeClassNames(
                  'min-h-8 shrink-0 rounded-full px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent max-sm:min-h-9 sm:px-3',
                  selected
                    ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/25'
                    : 'text-study-muted hover:text-study-ink',
                )}
              >
                {tab.label}
              </button>
            )
          })}
        </div>

        {/* --- Library & storage ------------------------------------------------------------ */}
        <section
          id="settings-panel-storage"
          role="tabpanel"
          aria-labelledby="settings-tab-storage"
          hidden={activeTab !== 'storage'}
          className="grid gap-6"
        >
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-reading text-[1.25rem] leading-[1.2] font-medium text-study-ink">
                Folders on this device
              </h2>
              <Button tone="secondary" size="compact" onClick={() => shell.navigate('library')}>
                Open Library
              </Button>
            </div>

            {storage && storage.warnings.length > 0 ? (
              <div
                role="note"
                className="grid gap-1.5 rounded-xl border border-study-warning/35 border-l-[3px] border-l-study-warning bg-study-warning/8 px-4 py-3"
              >
                <div className="flex items-center gap-2 text-style-body font-medium text-study-warning-text">
                  <ExclamationTriangleIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                  <span>Cloud-sync or folder location warning</span>
                </div>
                {storage.warnings.map((warning) => (
                  <p key={`${warning.key}:${warning.path}`} className="text-style-meta text-pretty text-study-text">
                    {warning.text}
                  </p>
                ))}
              </div>
            ) : null}

            <div className="overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
              {storageLoading && !storage ? (
                <p className="px-4 py-3.5 text-style-body text-study-muted">Loading storage folders&hellip;</p>
              ) : storage ? (
                <div className="divide-y divide-study-border">
                  <div className="grid gap-1 px-4 py-3.5">
                    <div className="flex items-center gap-2 text-style-body font-medium text-study-ink">
                      <FolderIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
                      <span>Data folder</span>
                    </div>
                    <p className="font-mono text-xs break-all text-study-text select-all">{storage.dataDir}</p>
                    <p className="text-style-meta">Notes, highlights, reading positions, and preferences.</p>
                  </div>
                  <div className="grid gap-1 px-4 py-3.5">
                    <div className="flex items-center gap-2 text-style-body font-medium text-study-ink">
                      <FolderIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
                      <span>Pack store</span>
                    </div>
                    <p className="font-mono text-xs break-all text-study-text select-all">{storage.packsDir}</p>
                    <p className="text-style-meta">Downloaded books, gazetteers, and offline maps.</p>
                  </div>
                  <div className="grid gap-1 px-4 py-3.5">
                    <div className="flex items-center gap-2 text-style-body font-medium text-study-ink">
                      <FolderIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
                      <span>Cache</span>
                    </div>
                    <p className="font-mono text-xs break-all text-study-text select-all">{storage.cacheDir}</p>
                    <p className="text-style-meta">Temporary map tiles cached for smoother browsing.</p>
                  </div>
                </div>
              ) : (
                <p className="px-4 py-3.5 text-style-body text-study-danger-text">
                  {storageError ?? 'Could not load storage details.'}
                </p>
              )}
            </div>
          </div>

          <div className="grid gap-3">
            <h2 className="text-reading text-[1.25rem] leading-[1.2] font-medium text-study-ink">Disk usage</h2>
            <div className="overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
              <dl className="divide-y divide-study-border">
                <div className="flex items-center justify-between gap-4 px-4 py-3">
                  <dt className="text-style-body text-study-text">Books &amp; packs</dt>
                  <dd className="text-style-body font-medium tabular-nums text-study-ink">
                    {storage ? formatStorageBytes(storage.sizes.packsBytes) : '\u2014'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 px-4 py-3">
                  <dt className="text-style-body text-study-text">Notes &amp; catalog</dt>
                  <dd className="text-style-body font-medium tabular-nums text-study-ink">
                    {storage ? formatStorageBytes(storage.sizes.dataBytes) : '\u2014'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 px-4 py-3">
                  <dt className="text-style-body text-study-text">Map tile cache</dt>
                  <dd className="text-style-body font-medium tabular-nums text-study-ink">
                    {storage ? formatStorageBytes(storage.sizes.tileCacheBytes) : '\u2014'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 bg-study-elevated/60 px-4 py-3">
                  <dt className="text-style-body font-medium text-study-ink">Total</dt>
                  <dd className="text-style-body font-semibold tabular-nums text-study-ink">
                    {storage ? formatStorageBytes(storage.sizes.totalBytes) : '\u2014'}
                  </dd>
                </div>
              </dl>
              <div className="flex flex-col gap-3 border-t panel-divider px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-style-body font-medium text-study-ink">Map tile cache</p>
                  <p className="text-style-meta text-pretty">
                    Removing cached tiles frees temporary space without touching downloaded books or offline packs.
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {confirmClearCache ? (
                    <>
                      <Button
                        tone="secondary"
                        size="compact"
                        disabled={clearingCache}
                        onClick={() => setConfirmClearCache(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        tone="primary"
                        size="compact"
                        disabled={clearingCache}
                        onClick={() => void handleClearTileCache()}
                      >
                        {clearingCache ? 'Clearing\u2026' : 'Confirm clear'}
                      </Button>
                    </>
                  ) : (
                    <Button
                      tone="secondary"
                      size="compact"
                      disabled={clearingCache}
                      onClick={() => {
                        setCacheMessage(null)
                        setConfirmClearCache(true)
                      }}
                    >
                      <TrashIcon aria-hidden="true" className="size-3.5 fill-current" />
                      Clear map tile cache
                    </Button>
                  )}
                </div>
              </div>
              {storage?.migrationBackups && storage.migrationBackups.deletableCount > 0 ? (
                <div className="flex flex-col gap-3 border-t panel-divider px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-style-body font-medium text-study-ink">Old migration backups</p>
                    <p className="text-style-meta text-pretty">
                      Automatic safety snapshots kept after completed library upgrades.
                    </p>
                  </div>
                  <Button
                    tone="secondary"
                    size="compact"
                    disabled={deletingBackups}
                    onClick={() => void handleDeleteMigrationBackups()}
                  >
                    <TrashIcon aria-hidden="true" className="size-3.5 fill-current" />
                    {deletingBackups
                      ? 'Deleting\u2026'
                      : `Delete old migration backups (${formatStorageBytes(storage.migrationBackups.deletableBytes)})`}
                  </Button>
                </div>
              ) : null}
            </div>
            {cacheMessage ? (
              <output className="block text-style-meta text-study-text">
                {cacheMessage}
              </output>
            ) : null}
            {backupMessage ? (
              <output className="block text-style-meta text-study-text">
                {backupMessage}
              </output>
            ) : null}
          </div>
        </section>

        {/* --- Reading & appearance --------------------------------------------------------- */}
        <section
          id="settings-panel-appearance"
          role="tabpanel"
          aria-labelledby="settings-tab-appearance"
          hidden={activeTab !== 'appearance'}
          className="grid gap-4"
        >
          <div className="grid gap-1">
            <h2 className="text-reading text-[1.25rem] leading-[1.2] font-medium text-study-ink">
              Reading &amp; appearance
            </h2>
            <p className="text-style-meta text-pretty">
              Adjust theme, interface and reading text size, and where detail panels open.
            </p>
          </div>

          <div className="divide-y divide-study-border overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
            <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="grid gap-0.5">
                <p className="text-style-body font-medium text-study-ink">Theme</p>
                <p className="text-style-meta text-pretty">
                  System follows your operating system&rsquo;s appearance live.
                </p>
              </div>
              <SegmentedControl
                label="Theme"
                options={THEME_OPTIONS}
                value={themePreference}
                onChange={setThemePreference}
              />
            </div>

            <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="grid gap-0.5">
                <p className="text-style-body font-medium text-study-ink">
                  Text size <span className="font-normal tabular-nums text-study-muted">{textScalePercent(scale)}</span>
                </p>
                <p className="text-style-meta text-pretty">
                  Scales labels, reading columns, and map lettering together.
                </p>
              </div>
              <TextScaleControl size="comfortable" />
            </div>

            <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="grid gap-0.5">
                <p className="text-style-body font-medium text-study-ink">Side panel dock</p>
                <p className="text-style-meta text-pretty">
                  Details, map cards, and your docked note open on this side on wide screens.
                </p>
              </div>
              <SegmentedControl
                label="Side panel dock"
                options={PANEL_SIDE_OPTIONS}
                value={panelSide}
                onChange={setPanelSide}
              />
            </div>
          </div>

          <p className="text-style-meta text-pretty text-study-faint">
            Everything stays stored locally on this device.
          </p>
        </section>

        {/* --- Packs & updates -------------------------------------------------------------- */}
        <section
          id="settings-panel-updates"
          role="tabpanel"
          aria-labelledby="settings-tab-updates"
          hidden={activeTab !== 'updates'}
          className="grid gap-4"
        >
          {/* Application updates (5-category PQC-verified feed + .prev rollback) */}
          <div className="grid gap-3" data-testid="settings-app-updates">
            <div className="grid gap-1">
              <h2 className="text-reading text-[1.25rem] leading-[1.2] font-medium text-study-ink">
                Updates
              </h2>
              <p className="text-style-meta text-pretty">
                Application updates are dual-signed and verified locally before installation.
              </p>
            </div>

            <div className="divide-y divide-study-border overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
              <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="grid gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-style-body font-medium text-study-ink">
                      Minnex Study v{appUpdates?.currentVersion ?? about.version}
                    </p>
                    <Badge tone="neutral">
                      {(appUpdates?.channel ?? 'latest') === 'beta' ? 'Beta channel' : 'Stable channel'}
                    </Badge>
                  </div>
                  <p className="text-style-meta text-pretty">
                    {prefs.offlineOnly
                      ? 'Update checks are paused while Offline-only mode is on.'
                      : appUpdates?.checkedAt
                        ? `Last checked ${formatDeviceTimestamp(appUpdates.checkedAt)}.`
                        : 'Checks once a day when automatic updates are enabled.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    tone="secondary"
                    size="compact"
                    disabled={appUpdatesBusy !== null || prefs.offlineOnly}
                    data-testid="app-updates-check-button"
                    onClick={() => void handleCheckAppUpdates()}
                  >
                    <ArrowPathIcon
                      aria-hidden="true"
                      className={mergeClassNames('size-3.5 fill-current', appUpdatesBusy === 'check' && 'animate-spin')}
                    />
                    {appUpdatesBusy === 'check' ? 'Checking\u2026' : 'Check for updates'}
                  </Button>
                </div>
              </div>

              <div className="px-4 py-4">
                <Toggle
                  name="autoAppUpdates"
                  label="Automatic app updates"
                  description="Check minnex.app once a day for app and security updates (sends app version and OS only; no device ID or IP logging)."
                  checked={!prefs.offlineOnly && (appUpdates?.enabled ?? true)}
                  className={prefs.offlineOnly || appUpdatesBusy !== null ? 'pointer-events-none opacity-65' : undefined}
                  onChange={(checked) => void handleAppUpdateSettings({ enabled: checked })}
                />
              </div>

              <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="grid gap-0.5">
                  <p className="text-style-body font-medium text-study-ink">Release channel</p>
                  <p className="text-style-meta text-pretty">
                    Stable receives vetted releases. Beta includes release candidates.
                  </p>
                </div>
                <SegmentedControl
                  label="Update channel"
                  options={UPDATE_CHANNEL_OPTIONS}
                  value={appUpdates?.channel ?? 'latest'}
                  onChange={(channel) => void handleAppUpdateSettings({ channel })}
                />
              </div>

              {appUpdates?.plan?.action === 'update_available' ? (
                <div className="grid gap-2.5 bg-study-elevated/50 px-4 py-4" data-testid="app-updates-plan-card">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-style-body font-medium text-study-ink">
                      {formatAppUpdateCategoryLabel(appUpdates.plan.effectiveCategory)} {appUpdates.plan.targetVersion}
                    </p>
                    <Badge tone={appUpdates.plan.effectiveCategory === 'security' || appUpdates.plan.effectiveCategory === 'manual' ? 'warning' : 'accent'}>
                      {appUpdates.plan.effectiveCategory}
                    </Badge>
                  </div>
                  <p className="text-style-meta text-pretty text-study-text">
                    {appUpdates.plan.effectiveCategory === 'manual'
                      ? appUpdates.plan.manualReason ?? `Version ${appUpdates.plan.targetVersion} requires installing a fresh package.`
                      : appUpdates.plan.applicableReleases.at(-1)?.summary ?? `Version ${appUpdates.plan.targetVersion} is available.`}
                  </p>
                  {appUpdates.plan.requiresMigrationSnapshot ? (
                    <p className="text-style-meta text-pretty text-study-muted">
                      An automatic backup snapshot of your library is created before updating, and your previous version is retained until verification completes.
                    </p>
                  ) : null}
                  {appUpdates.plan.manualCommand ? (() => {
                    const manualCmd = appUpdates.plan.manualCommand
                    return (
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="rounded bg-study-base px-2.5 py-1.5 font-mono text-xs text-study-text inset-ring inset-ring-study-ink/10 select-all">
                          {manualCmd}
                        </code>
                        <Button
                          tone="secondary"
                          size="compact"
                          onClick={() => void handleCopyManualCommand(manualCmd)}
                        >
                          {copiedManualCmd ? 'Copied' : 'Copy command'}
                        </Button>
                      </div>
                    )
                  })() : null}
                  <div className="flex flex-wrap items-center gap-2">
                    {appUpdates.plan.effectiveCategory === 'manual' ? (
                      <Button
                        tone="primary"
                        size="compact"
                        onClick={() => window.open(appUpdates.downloadUrl || 'https://minnex.app/download', '_blank', 'noopener,noreferrer')}
                      >
                        Download installer
                      </Button>
                    ) : (
                      <Button
                        tone="primary"
                        size="compact"
                        disabled={appUpdatesBusy !== null}
                        onClick={() => void handleInstallAppUpdate()}
                      >
                        {appUpdatesBusy === 'install'
                          ? 'Starting\u2026'
                          : appUpdates.plan.requiresMigrationSnapshot
                            ? 'Back up & update now'
                            : appUpdates.plan.effectiveCategory === 'security'
                              ? 'Update & restart now'
                              : 'Restart to update'}
                      </Button>
                    )}
                  </div>
                </div>
              ) : null}

              {appUpdates?.canRestorePreviousVersion ? (
                <div
                  className="flex flex-col gap-3 bg-study-warning/8 px-4 py-4 sm:flex-row sm:items-center sm:justify-between"
                  data-testid="app-updates-restore-prev"
                >
                  <div className="grid gap-0.5">
                    <p className="text-style-body font-medium text-study-ink">
                      Previous version retained{appUpdates.previousVersion ? ` (${appUpdates.previousVersion})` : ''}
                    </p>
                    <p className="text-style-meta text-pretty">
                      Restore the prior application binary offline without re-downloading.
                    </p>
                  </div>
                  <Button
                    tone="secondary"
                    size="compact"
                    disabled={appUpdatesBusy !== null}
                    onClick={() => void handleRestorePreviousVersion()}
                  >
                    {appUpdatesBusy === 'restore' ? 'Restoring\u2026' : 'Restore previous version'}
                  </Button>
                </div>
              ) : null}
            </div>

            {appUpdatesMessage ? (
              <output className="block text-style-meta text-study-text">{appUpdatesMessage}</output>
            ) : null}
            {appUpdatesError ? (
              <p role="alert" className="text-style-meta text-study-danger-text">{appUpdatesError}</p>
            ) : null}
          </div>

          <div className="grid gap-1 pt-2">
            <h2 className="text-reading text-[1.25rem] leading-[1.2] font-medium text-study-ink">
              Packs &amp; updates
            </h2>
            <p className="text-style-meta text-pretty">
              Keep your downloaded books, gazetteers, and historical maps verified and current.
            </p>
          </div>

          <div className="divide-y divide-study-border overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
            <div className="px-4 py-4">
              <Toggle
                name="autoUpdate"
                label="Check and update automatically"
                description="Quietly checks installed packs after launch and applies verified updates."
                checked={prefs.autoUpdate}
                onChange={(checked) => void updatePref({ autoUpdate: checked })}
              />
            </div>

            <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="grid gap-0.5">
                <p className="text-style-body font-medium text-study-ink">Manual update check</p>
                <p className="text-style-meta tabular-nums text-pretty">
                  {library.loading
                    ? 'Reading installed packs\u2026'
                    : installedDownloadables.length === 0
                      ? 'No offline packs downloaded yet.'
                      : `${installedDownloadables.length} offline ${installedDownloadables.length === 1 ? 'pack' : 'packs'} installed${updatesReadyCount > 0 ? ` \u00b7 ${updatesReadyCount} ready to update` : ''}.`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  tone="secondary"
                  size="compact"
                  disabled={checkingUpdates || prefsLoading}
                  onClick={() => void handleCheckForUpdates()}
                >
                  <ArrowPathIcon
                    aria-hidden="true"
                    className={mergeClassNames('size-3.5 fill-current', checkingUpdates && 'animate-spin')}
                  />
                  {checkingUpdates ? 'Checking\u2026' : 'Check for updates'}
                </Button>
                <Button tone="ghost" size="compact" onClick={() => shell.navigate('library')}>
                  Library
                </Button>
              </div>
            </div>
          </div>

          {updateStatus ? (
            <output className="block text-style-meta text-study-text">
              {updateStatus}
            </output>
          ) : null}
          {prefsError ? (
            <p role="alert" className="text-style-meta text-study-danger-text">
              {prefsError}
            </p>
          ) : null}

          <div className="grid gap-3 pt-4" data-testid="agent-mcp-access">
            <div className="grid gap-1">
              <h2 className="text-reading text-[1.25rem] leading-[1.2] font-medium text-study-ink">
                Agent and MCP access
              </h2>
              <p className="text-style-meta text-pretty">
                Choose what local AI agents and MCP tools can do in Minnex Study. Read access is on by default; write
                groups stay off until you turn them on.
              </p>
            </div>

            <div className="divide-y divide-study-border overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
              {PERMISSION_GROUP_OPTIONS.map((option) => (
                <div key={option.id} className="px-4 py-4">
                  <Toggle
                    name={`mcp-permission-${option.id}`}
                    label={option.label}
                    description={option.description}
                    checked={surfacesPerms.mcpPermissions.includes(option.id)}
                    onChange={(checked) => void toggleMcpPermission(option.id, checked)}
                  />
                </div>
              ))}

              <div className="grid gap-2.5 px-4 py-4">
                <div className="grid gap-0.5">
                  <p className="text-style-body font-medium text-study-ink">Connect an MCP client</p>
                  <p className="text-style-meta text-pretty">
                    Point your local assistant to this command. It uses the permissions above, or pass{' '}
                    <code className="rounded bg-study-elevated px-1 py-0.5 font-mono text-[0.85em] text-study-ink">
                      --allow read,organize
                    </code>{' '}
                    for one session.
                  </p>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <code
                    data-testid="mcp-command-snippet"
                    className="min-w-0 flex-1 rounded-lg bg-study-base px-3 py-2 font-mono text-xs text-study-text inset-ring inset-ring-study-ink/10 select-all"
                  >
                    {MCP_COMMAND_SNIPPET}
                  </code>
                  <Button
                    tone="primary"
                    size="compact"
                    className="shrink-0"
                    data-testid="mcp-copy-command"
                    onClick={() => void handleCopyMcpCommand()}
                  >
                    {copiedMcpCommand ? (
                      <CheckIcon aria-hidden="true" className="size-3.5 fill-current" />
                    ) : (
                      <ClipboardDocumentIcon aria-hidden="true" className="size-3.5 fill-current" />
                    )}
                    {copiedMcpCommand ? 'Copied' : 'Copy command'}
                  </Button>
                </div>
              </div>
            </div>

            {surfacesError ? (
              <p role="alert" className="text-style-meta text-study-danger-text">
                {surfacesError}
              </p>
            ) : null}
          </div>
        </section>

        {/* --- Devices & sharing ------------------------------------------------------------ */}
        <section
          id="settings-panel-devices"
          role="tabpanel"
          aria-labelledby="settings-tab-devices"
          hidden={activeTab !== 'devices'}
          className="grid gap-4"
        >
          <DevicesSharingPanel active={activeTab === 'devices'} />
        </section>

        {/* --- Online & privacy ------------------------------------------------------------- */}
        <section
          id="settings-panel-privacy"
          role="tabpanel"
          aria-labelledby="settings-tab-privacy"
          hidden={activeTab !== 'privacy'}
          className="grid gap-4"
        >
          <div className="grid gap-1">
            <h2 className="text-reading text-[1.25rem] leading-[1.2] font-medium text-study-ink">
              Online &amp; privacy
            </h2>
            <p className="text-style-meta text-pretty">
              Minnex Study works offline by default. Choose when optional online services may be contacted.
            </p>
          </div>

          <div className="divide-y divide-study-border overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
            <div className="px-4 py-4">
              <Toggle
                name="offlineOnly"
                label="Offline-only mode"
                description="Stops all external network requests, including reference previews, online map layers, and update checks."
                checked={prefs.offlineOnly}
                onChange={(checked) => void updatePref({ offlineOnly: checked })}
              />
            </div>
            <div className="grid gap-1 px-4 py-4">
              <Toggle
                name="onlinePreviews"
                label="Reference previews"
                description="Fetch Wikipedia, Wikidata, and Pleiades summary cards when viewing people and places."
                checked={prefs.onlinePreviews}
                onChange={(checked) => void updatePref({ onlinePreviews: checked })}
              />
              {prefs.offlineOnly ? (
                <p className="text-style-meta text-study-faint">Paused while Offline-only mode is on.</p>
              ) : null}
            </div>
            <div className="grid gap-1 px-4 py-4">
              <Toggle
                name="onlineMapTiles"
                label="Online map layers"
                description="Load OpenHistoricalMap and satellite or terrain tiles over the network when online."
                checked={prefs.onlineMapTiles}
                onChange={(checked) => void updatePref({ onlineMapTiles: checked })}
              />
              {prefs.offlineOnly ? (
                <p className="text-style-meta text-study-faint">Paused while Offline-only mode is on.</p>
              ) : null}
            </div>
          </div>

          {prefsError ? (
            <p role="alert" className="text-style-meta text-study-danger-text">
              {prefsError}
            </p>
          ) : null}

          <div className="grid gap-3 pt-4" data-testid="agent-mcp-access">
            <div className="grid gap-1">
              <h2 className="text-reading text-[1.25rem] leading-[1.2] font-medium text-study-ink">
                Agent and MCP access
              </h2>
              <p className="text-style-meta text-pretty">
                Choose what local AI agents and MCP tools can do in Minnex Study. Read access is on by default; write
                groups stay off until you turn them on.
              </p>
            </div>

            <div className="divide-y divide-study-border overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
              {PERMISSION_GROUP_OPTIONS.map((option) => (
                <div key={option.id} className="px-4 py-4">
                  <Toggle
                    name={`mcp-permission-${option.id}`}
                    label={option.label}
                    description={option.description}
                    checked={surfacesPerms.mcpPermissions.includes(option.id)}
                    onChange={(checked) => void toggleMcpPermission(option.id, checked)}
                  />
                </div>
              ))}

              <div className="grid gap-2.5 px-4 py-4">
                <div className="grid gap-0.5">
                  <p className="text-style-body font-medium text-study-ink">Connect an MCP client</p>
                  <p className="text-style-meta text-pretty">
                    Point your local assistant to this command. It uses the permissions above, or pass{' '}
                    <code className="rounded bg-study-elevated px-1 py-0.5 font-mono text-[0.85em] text-study-ink">
                      --allow read,organize
                    </code>{' '}
                    for one session.
                  </p>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <code
                    data-testid="mcp-command-snippet"
                    className="min-w-0 flex-1 rounded-lg bg-study-base px-3 py-2 font-mono text-xs text-study-text inset-ring inset-ring-study-ink/10 select-all"
                  >
                    {MCP_COMMAND_SNIPPET}
                  </code>
                  <Button
                    tone="primary"
                    size="compact"
                    className="shrink-0"
                    data-testid="mcp-copy-command"
                    onClick={() => void handleCopyMcpCommand()}
                  >
                    {copiedMcpCommand ? (
                      <CheckIcon aria-hidden="true" className="size-3.5 fill-current" />
                    ) : (
                      <ClipboardDocumentIcon aria-hidden="true" className="size-3.5 fill-current" />
                    )}
                    {copiedMcpCommand ? 'Copied' : 'Copy command'}
                  </Button>
                </div>
              </div>
            </div>

            {surfacesError ? (
              <p role="alert" className="text-style-meta text-study-danger-text">
                {surfacesError}
              </p>
            ) : null}
          </div>
        </section>

        {/* --- About & licenses ------------------------------------------------------------- */}
        <section
          id="settings-panel-about"
          role="tabpanel"
          aria-labelledby="settings-tab-about"
          hidden={activeTab !== 'about'}
          className="grid gap-4"
        >
          <div className="grid gap-4 rounded-xl bg-study-surface p-5 inset-ring inset-ring-study-ink/10">
            <div className="flex flex-wrap items-center gap-3.5">
              <StudyBrandMark />
              <div className="grid gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-reading text-[1.25rem] leading-[1.2] font-medium text-study-ink">
                    {about.name} v{about.version}
                  </h2>
                  <Badge tone="neutral">{about.license}</Badge>
                </div>
                <p className="text-style-meta">Local-first reading, historical atlas, and study notes.</p>
              </div>
            </div>
            <p className="text-style-body text-pretty text-study-text">
              Your books, maps, highlights, and notes stay on this device. Minnex Study uses no accounts, no cloud
              sync, and no telemetry.
            </p>
          </div>

          <div className="overflow-hidden rounded-xl bg-study-surface inset-ring inset-ring-study-ink/10">
            <Disclosure heading="Third-party notices" storageKey="settings-third-party-notices">
              {aboutError && !about.notices ? (
                <p className="text-style-meta text-study-danger-text">{aboutError}</p>
              ) : (
                <NoticesViewer markdown={about.notices} />
              )}
            </Disclosure>
          </div>
        </section>
      </div>
    </ApplicationShell>
  )
}
