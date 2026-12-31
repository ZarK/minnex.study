import {
  ArrowTopRightOnSquareIcon,
  CheckIcon,
  ClipboardDocumentIcon,
  GlobeAltIcon,
  XMarkIcon,
} from '@heroicons/react/16/solid'
import { useEffect, useId, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

import {
  fetchKnowledgePreview,
  hasKnowledgePreview,
  previewAttributionLine,
  previewProviderLabel,
  type KnowledgePreview,
} from '../../resources/knowledge-preview-api'
import { readCachedStudyPreferences, subscribeStudyPreferences } from '../../resources/settings-api'
import { queryFocusable, trapTabKey } from '../focus-trap'
import { normalizeHistoricalEraNotation } from '../atlas/world/year-format'
import { useShell } from '../layout/shell-context'
import { mergeClassNames } from '../merge-class-names'
import { Badge, Button, IconButton } from '../primitives'

export interface SourcePreviewLinkProperties {
  ariaLabel?: string
  children?: ReactNode
  className?: string
  description?: string
  href: string
  stopPropagation?: boolean
  title?: string
}

export type SourcePreviewUnavailableReason =
  | 'offline-only'
  | 'previews-disabled'
  | 'offline'
  | 'fetch-failed'

export type SourcePreviewState =
  | { status: 'loading' }
  | { status: 'ready'; preview: KnowledgePreview }
  | { status: 'external' }
  | { status: 'unavailable'; reason: SourcePreviewUnavailableReason; message: string }

export interface SourcePreviewDialogProperties {
  description?: string
  fetchable: boolean
  initialState?: SourcePreviewState
  offline?: boolean
  onClose: () => void
  returnFocusTo?: RefObject<HTMLAnchorElement | null>
  sourceUrl: string
  title?: string
}

export function formatSourceDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '')
  } catch {
    return url
  }
}

export function formatSiteLabel(url: string): string {
  const label = previewProviderLabel(url)
  return label.startsWith('www.') ? label.slice(4) : label
}

export function resolveInitialPreviewState(
  sourceUrl: string,
  fetchable: boolean,
  options: { offlineOnly?: boolean; onlinePreviews?: boolean; online?: boolean } = {},
): SourcePreviewState {
  if (!fetchable) return { status: 'external' }
  const siteLabel = formatSiteLabel(sourceUrl)
  if (options.offlineOnly) {
    return {
      status: 'unavailable',
      reason: 'offline-only',
      message: `Offline-only mode is on, so live previews from ${siteLabel} are paused. You can copy the link or open the page in your browser.`,
    }
  }
  if (options.onlinePreviews === false) {
    return {
      status: 'unavailable',
      reason: 'previews-disabled',
      message: `Online reference previews are turned off in Settings. You can copy the link or open ${siteLabel} in your browser.`,
    }
  }
  if (options.online === false) {
    return {
      status: 'unavailable',
      reason: 'offline',
      message: `You appear to be offline, so a live preview from ${siteLabel} could not be fetched. You can try again once connected, copy the link, or open the page in your browser.`,
    }
  }
  return { status: 'loading' }
}

export function formatPreviewFailureMessage(error: unknown, siteLabel: string): string {
  const rawMessage = error && typeof error === 'object' && 'problem' in error
    ? (error as { problem?: { message?: unknown } }).problem?.message
    : undefined
  const detail = typeof rawMessage === 'string' ? rawMessage.trim() : ''
  if (!detail) {
    return `A short preview from ${siteLabel} could not be loaded right now. You can try again, copy the link, or open the full page.`
  }
  const normalized = /[.!?]$/.test(detail) ? detail : `${detail}.`
  if (/\btry again\b/i.test(normalized)) {
    return `${normalized} You can also copy the link or open the full page.`
  }
  return `${normalized} You can try again, copy the link, or open the full page.`
}

export function resolvePreviewFailureState(
  error: unknown,
  siteLabel: string,
  options: { offlineOnly?: boolean } = {},
): Extract<SourcePreviewState, { status: 'unavailable' }> {
  const problemCode = error && typeof error === 'object' && 'problem' in error
    ? (error as { problem?: { code?: unknown } }).problem?.code
    : undefined
  if (problemCode === 'offline-mode') {
    const reason: SourcePreviewUnavailableReason = options.offlineOnly ? 'offline-only' : 'previews-disabled'
    return {
      status: 'unavailable',
      reason,
      message: options.offlineOnly
        ? `Offline-only mode is on, so live previews from ${siteLabel} are paused. You can copy the link or open the page in your browser.`
        : `Online reference previews are turned off in Settings. You can copy the link or open ${siteLabel} in your browser.`,
    }
  }
  return {
    status: 'unavailable',
    reason: 'fetch-failed',
    message: formatPreviewFailureMessage(error, siteLabel),
  }
}

export function handleSourcePreviewKeyDown(
  event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'preventDefault' | 'stopPropagation'> & {
    stopImmediatePropagation?: () => void
  },
  options: {
    dialog: HTMLElement | null
    onClose: () => void
  },
): boolean {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation?.()
    options.onClose()
    return true
  }
  trapTabKey(event as KeyboardEvent, options.dialog)
  return false
}

async function copyUrlToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to selection copy below when Clipboard API is unavailable.
  }
  if (typeof document === 'undefined') return false
  const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const field = document.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.style.position = 'fixed'
  field.style.opacity = '0'
  document.body.append(field)
  field.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    field.remove()
    previouslyFocused?.focus()
  }
}

export function SourcePreviewLink({
  ariaLabel,
  children,
  className,
  description,
  href,
  stopPropagation = false,
  title,
}: SourcePreviewLinkProperties) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLAnchorElement>(null)
  const label = children ?? previewProviderLabel(href)

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (stopPropagation) event.stopPropagation()
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    setOpen(true)
  }

  return (
    <>
      <a
        ref={trigger}
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        onClick={handleClick}
        className={className}
      >
        {label}
      </a>
      {open && typeof document !== 'undefined'
        ? createPortal(
            <SourcePreviewDialog
              sourceUrl={href}
              fetchable={hasKnowledgePreview(href)}
              title={title}
              description={description}
              onClose={() => setOpen(false)}
              returnFocusTo={trigger}
            />,
            document.body,
          )
        : null}
    </>
  )
}

export function SourcePreviewDialog({
  description,
  fetchable,
  initialState,
  offline,
  onClose,
  returnFocusTo,
  sourceUrl,
  title: callerTitle,
}: SourcePreviewDialogProperties) {
  const shell = useShell()
  const [prefs, setPrefs] = useState(() => readCachedStudyPreferences())
  const isOnline = offline === undefined ? shell.online : !offline
  const [retry, setRetry] = useState(0)
  const [copied, setCopied] = useState(false)
  const [state, setState] = useState<SourcePreviewState>(() =>
    initialState
    ?? resolveInitialPreviewState(sourceUrl, fetchable, {
      offlineOnly: prefs.offlineOnly,
      onlinePreviews: prefs.onlinePreviews,
      online: isOnline,
    }),
  )
  const dialog = useRef<HTMLDivElement>(null)
  const copiedTimer = useRef<number | null>(null)
  const closedRef = useRef(false)
  const headingId = useId()
  const descriptionId = useId()

  const closeOnce = () => {
    if (closedRef.current) return
    closedRef.current = true
    onClose()
  }

  useEffect(() => subscribeStudyPreferences(setPrefs), [])

  useEffect(() => () => {
    if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current)
  }, [])

  useEffect(() => {
    closedRef.current = false
    const applicationRoot = document.getElementById('root')
    const applicationWasInert = applicationRoot?.hasAttribute('inert') ?? false
    applicationRoot?.setAttribute('inert', '')
    queryFocusable(dialog.current)[0]?.focus()
    const handleKey = (event: KeyboardEvent) => {
      handleSourcePreviewKeyDown(event, { dialog: dialog.current, onClose: closeOnce })
    }
    // Capture phase ensures Escape closes ONLY this modal and never leaks to cards,
    // inspectors, popovers, or filters behind it.
    document.addEventListener('keydown', handleKey, true)
    return () => {
      document.removeEventListener('keydown', handleKey, true)
      if (applicationRoot && !applicationWasInert) applicationRoot.removeAttribute('inert')
      returnFocusTo?.current?.focus()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const fallbackSiteLabel = formatSiteLabel(sourceUrl)

  useEffect(() => {
    if (initialState && retry === 0) return
    const next = resolveInitialPreviewState(sourceUrl, fetchable, {
      offlineOnly: prefs.offlineOnly,
      onlinePreviews: prefs.onlinePreviews,
      online: isOnline,
    })
    if (next.status !== 'loading') {
      setState(next)
      return
    }
    const controller = new AbortController()
    setState({ status: 'loading' })
    fetchKnowledgePreview(sourceUrl, { signal: controller.signal })
      .then((preview) => setState({ status: 'ready', preview }))
      .catch((error: unknown) => {
        if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') return
        setState(resolvePreviewFailureState(error, fallbackSiteLabel, { offlineOnly: prefs.offlineOnly }))
      })
    return () => controller.abort()
  }, [fetchable, sourceUrl, retry, prefs.offlineOnly, prefs.onlinePreviews, isOnline, fallbackSiteLabel, initialState])

  const trimmedTitle = callerTitle?.trim() || null
  const trimmedDescription = description?.trim() || null
  const fullUrl = state.status === 'ready' ? state.preview.url : sourceUrl
  const providerLabel = state.status === 'ready' ? state.preview.providerLabel : fallbackSiteLabel
  const domain = formatSourceDomain(fullUrl)
  const heading = state.status === 'ready'
    ? state.preview.title
    : trimmedTitle
      ?? (state.status === 'external' ? 'External reference' : `${providerLabel} preview`)

  const handleCopyLink = async () => {
    const ok = await copyUrlToClipboard(fullUrl)
    if (!ok) return
    setCopied(true)
    if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div
      data-source-preview-dialog=""
      className="fixed inset-0 z-[70] grid items-end bg-study-scrim/70 sm:place-items-center sm:p-4"
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => {
        event.stopPropagation()
        if (event.target === event.currentTarget) closeOnce()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          closeOnce()
        }
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        className="grid max-h-[92dvh] w-full grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-t-2xl border border-study-ink/10 bg-study-elevated shadow-xl sm:max-h-[85dvh] sm:max-w-2xl sm:rounded-xl"
      >
        <header className="flex items-start gap-3 border-b border-study-ink/10 px-4 py-3 sm:px-5 sm:py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge>{state.status === 'external' ? domain : providerLabel}</Badge>
              {state.status === 'external' && trimmedTitle ? (
                <span className="text-style-meta text-study-muted">External reference</span>
              ) : null}
            </div>
            <h2 id={headingId} className="mt-1.5 text-balance font-serif text-style-display text-study-ink">
              {heading}
            </h2>
          </div>
          <IconButton
            label={state.status === 'external' ? 'Close external reference preview' : `Close ${providerLabel} preview`}
            onClick={closeOnce}
          >
            <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
        </header>

        <div id={descriptionId} className="min-h-0 overflow-y-auto px-4 py-5 sm:px-5">
          {state.status === 'loading' ? (
            <div role="status" className="grid min-h-40 place-items-center text-center">
              <div className="grid max-w-sm gap-2">
                <span aria-hidden="true" className="mx-auto size-2 animate-pulse rounded-full bg-study-accent" />
                <p className="text-style-body text-study-muted">Opening a short preview…</p>
              </div>
            </div>
          ) : state.status === 'external' ? (
            <div data-source-preview-card="external" className="grid gap-4">
              <p className="text-style-body text-pretty text-study-text">
                {trimmedDescription ?? 'This external reference opens outside Minnex Study in your browser. Review or copy the address below before leaving.'}
              </p>
              <div className="grid gap-1.5 rounded-xl border border-study-ink/10 bg-study-surface p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-style-meta text-study-muted">
                  <span className="inline-flex items-center gap-1.5 font-medium text-study-ink">
                    <GlobeAltIcon aria-hidden="true" className="size-3.5 shrink-0 fill-study-muted" />
                    {domain}
                  </span>
                  <span>External reference</span>
                </div>
                <p data-source-preview-url="" className="break-all font-mono text-style-meta text-study-text select-all">
                  {fullUrl}
                </p>
              </div>
            </div>
          ) : state.status === 'unavailable' ? (
            <div
              role="status"
              data-source-preview-card="unavailable"
              data-source-preview-reason={state.reason}
              className="grid gap-4 rounded-xl border border-study-ink/10 bg-study-surface p-4 sm:p-5"
            >
              <div className="grid gap-1.5">
                <p className="text-style-body text-pretty text-study-text">{state.message}</p>
                {trimmedDescription ? <p className="text-style-meta text-pretty text-study-muted">{trimmedDescription}</p> : null}
              </div>
              <div className="grid gap-1.5 rounded-lg border border-study-ink/10 bg-study-base px-3 py-2.5">
                <span className="inline-flex items-center gap-1.5 text-style-meta font-medium text-study-ink">
                  <GlobeAltIcon aria-hidden="true" className="size-3.5 shrink-0 fill-study-muted" />
                  {domain}
                </span>
                <p data-source-preview-url="" className="break-all font-mono text-style-meta text-study-text select-all">
                  {fullUrl}
                </p>
              </div>
              <div>
                <Button size="compact" tone="secondary" onClick={() => setRetry((value) => value + 1)}>
                  Try again
                </Button>
              </div>
            </div>
          ) : (
            <div data-source-preview-card="ready" className="grid gap-6">
              {state.preview.extract ? (
                <p className="text-reading text-lg/8 whitespace-pre-line text-pretty text-study-text">
                  {normalizeHistoricalEraNotation(state.preview.extract)}
                </p>
              ) : null}
              {state.preview.sections && state.preview.sections.length > 0 ? (
                state.preview.sections.map((section) => (
                  <section key={section.heading} className="grid gap-2">
                    <h3 className="text-style-section text-study-ink">{section.heading}</h3>
                    <dl className="grid gap-1.5">
                      {section.facts.map((fact) => (
                        <div key={`${section.heading}-${fact.label}`} className="grid gap-0.5 sm:grid-cols-[minmax(8rem,12rem)_minmax(0,1fr)] sm:gap-3">
                          <dt className="font-medium text-study-ink">{fact.label}</dt>
                          <dd className="text-pretty text-study-text">{fact.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                ))
              ) : state.preview.facts && state.preview.facts.length > 0 ? (
                <dl className="grid gap-1.5">
                  {state.preview.facts.map((fact) => (
                    <div key={fact.label} className="grid gap-0.5 sm:grid-cols-[minmax(8rem,12rem)_minmax(0,1fr)] sm:gap-3">
                      <dt className="font-medium text-study-ink">{fact.label}</dt>
                      <dd className="text-pretty text-study-text">{fact.value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </div>
          )}
        </div>

        <footer className="flex flex-wrap items-center gap-2 border-t border-study-ink/10 px-4 py-3 sm:px-5">
          {/* The attribution and license in words (mockup 31) — every provider names
              itself and its terms the way its own pages do. */}
          <p className="min-w-0 flex-1 text-pretty text-style-meta text-study-muted">
            {previewAttributionLine(fullUrl)}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button tone="secondary" onClick={() => void handleCopyLink()} data-source-preview-copy="">
              {copied ? (
                <CheckIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
              ) : (
                <ClipboardDocumentIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
              )}
              {copied ? 'Copied' : 'Copy link'}
            </Button>
            <Button tone="ghost" onClick={closeOnce}>Close</Button>
            <a
              href={fullUrl}
              target="_blank"
              rel="noreferrer noopener"
              data-source-preview-open=""
              className={mergeClassNames(
                'relative inline-flex min-h-9 items-center justify-center gap-2 rounded-lg bg-study-accent px-3.5 py-2 text-style-body font-medium text-study-accent-ink ring-1 ring-study-accent transition-colors hover:brightness-95 max-sm:min-h-11 pointer-coarse:min-h-11',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent',
              )}
            >
              Open {providerLabel}
              <ArrowTopRightOnSquareIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
            </a>
          </div>
        </footer>
      </div>
    </div>
  )
}
