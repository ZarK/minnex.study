import { ArrowTopRightOnSquareIcon, EllipsisHorizontalIcon, GlobeAltIcon } from '@heroicons/react/16/solid'
import { Children, createContext, useContext, useEffect, useId, useRef, useState, type ComponentType, type ReactNode, type SVGProps } from 'react'

import type { Provenance } from '../../domain/atlas'
import { formatSiteLabel, SourcePreviewLink } from '../knowledge/SourcePreviewLink'
import { mergeClassNames } from '../merge-class-names'
import { Button, Disclosure, IconButton, InfoIcon } from '../primitives'
import { joinNames, splitSummary } from './object-card-model'

// The one object anatomy (final design, "object_card"), as presentational parts any kind of
// thing can be built from: a person, group, or place from the books, a realm, city, or find
// on the map, a passage. The order is fixed and every part renders only when it has content:
//
//   1. name (with "Also called …")      ObjectTitle
//   2. one meta line                      ObjectMetaLine
//   3. a short summary                    ObjectSummary
//   4. at most three actions plus ⋯       ObjectActions
//   5. sections, only when they have content (Key facts, Appears in, Connections, Your
//      notes)                             ObjectSection
//   6. Sources & details, collapsed, last SourcesAndDetails
//
// Two containers share it: `compact` fits the 320–352px side panel or the docked atlas card;
// `page` is a person's or place's own page at reading width.

export type ObjectCardVariant = 'compact' | 'page'

const ObjectCardVariantContext = createContext<ObjectCardVariant>('compact')

export function useObjectCardVariant(): ObjectCardVariant {
  return useContext(ObjectCardVariantContext)
}

export interface ObjectCardProperties {
  children: ReactNode
  className?: string
  // The thing's name, so assistive technology announces what the card is about.
  label: string
  variant: ObjectCardVariant
}

export function ObjectCard({ children, className, label, variant }: ObjectCardProperties) {
  return (
    <ObjectCardVariantContext.Provider value={variant}>
      <article
        aria-label={label}
        className={mergeClassNames(
          variant === 'page'
            ? 'mx-auto grid w-full max-w-[44rem] min-w-0 content-start gap-6 px-4 py-6 sm:px-6 sm:py-8'
            : 'grid min-w-0 content-start',
          className,
        )}
      >
        {children}
      </article>
    </ObjectCardVariantContext.Provider>
  )
}

// The top of the card: name, meta line, summary and actions, kept together.
export function ObjectCardHead({ children, className }: { children: ReactNode; className?: string }) {
  const variant = useObjectCardVariant()
  return <div className={mergeClassNames('grid min-w-0', variant === 'page' ? 'gap-4' : 'gap-1.5 px-3 py-2', className)}>{children}</div>
}

// The card's sections, divided like every other panel. On a page they sit on one quiet
// surface so the anatomy reads as one object, not a stack of boxes.
export function ObjectSections({ children, className }: { children: ReactNode; className?: string }) {
  const variant = useObjectCardVariant()
  return (
    <div
      className={mergeClassNames(
        'min-w-0 divide-y divide-study-ink/8',
        variant === 'page' ? 'overflow-hidden rounded-xl bg-study-elevated inset-ring inset-ring-study-ink/8' : 'border-t panel-divider',
        className,
      )}
    >
      {children}
    </div>
  )
}

export interface ObjectTitleProperties {
  aliases?: readonly string[]
  children?: ReactNode
  // Id for the heading, so a section can point back at the name.
  id?: string
  // The identity medallion, shown on the page only.
  medallion?: ReactNode
  name: string
}

// The name alone: no kind badge, no "Selection" heading. "Also called …" sits right under it,
// and the meta line (children) follows.
export function ObjectTitle({ aliases = [], children, id, medallion, name }: ObjectTitleProperties) {
  const variant = useObjectCardVariant()
  const Heading = variant === 'page' ? 'h1' : 'h2'
  return (
    <div className="flex min-w-0 items-start gap-4">
      {variant === 'page' && medallion ? medallion : null}
      <div className="grid min-w-0 flex-1 gap-1">
        {/* Focusable from script only: a search choice hands the keyboard to the card it opened. */}
        <Heading
          id={id}
          tabIndex={-1}
          data-object-title=""
          className={mergeClassNames(
            'text-reading text-balance break-words text-study-ink outline-none',
            variant === 'page' ? 'text-style-display' : 'text-[1.125rem] leading-snug font-medium',
          )}
        >
          {name}
        </Heading>
        {aliases.length > 0 ? <p className="text-style-meta text-pretty">Also called {joinNames(aliases, 3)}</p> : null}
        {children}
      </div>
    </div>
  )
}

export interface ObjectMetaLineProperties {
  // Small exception badges only (Debated, Location approximate).
  badges?: ReactNode
  // A trailing jump such as "2 of your notes".
  children?: ReactNode
  parts: readonly string[]
}

// kind · book · time · count, as one line of quiet text.
export function ObjectMetaLine({ badges, children, parts }: ObjectMetaLineProperties) {
  if (parts.length === 0 && !badges && !children) return null
  if (parts.length === 0) {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
        {badges}
        {children}
      </div>
    )
  }
  return (
    <div className="min-w-0 text-style-meta leading-snug text-pretty tabular-nums">
      <span>{parts.join(' · ')}</span>
      {badges ? <span className="ml-1.5 inline-flex align-middle">{badges}</span> : null}
      {children ? <span className="ml-1.5 inline-flex align-middle">{children}</span> : null}
    </div>
  )
}

// A link-styled control inside the meta line ("2 of your notes").
export function ObjectMetaLink({ children, onSelect }: { children: ReactNode; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="min-h-6 rounded-sm text-style-meta text-study-accent-text underline decoration-study-accent/40 underline-offset-2 hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
    >
      {children}
    </button>
  )
}

// A small exception badge on the meta line. Kept to a few honest words; the detail lives in
// Sources & details.
export function ObjectBadge({ children, title, tone = 'warning' }: { children: ReactNode; title?: string; tone?: 'debated' | 'warning' }) {
  return (
    <span
      title={title}
      className={mergeClassNames(
        'inline-flex min-h-5 items-center rounded-md px-1.5 text-style-meta font-medium inset-ring',
        tone === 'debated'
          ? 'bg-study-debated/12 text-study-debated-text inset-ring-study-debated/25'
          : 'bg-study-warning/12 text-study-warning-text inset-ring-study-warning/20',
      )}
    >
      {children}
      {title ? <span className="sr-only">: {title}</span> : null}
    </span>
  )
}

export interface ObjectSummaryProperties {
  // Explains a generated summary behind the ⓘ ("machine-generated from …").
  note?: { label: string; content: ReactNode }
  text: string
}

// Two or three sentences lead; anything longer is one "Read more" away, never cut.
export function ObjectSummary({ note, text }: ObjectSummaryProperties) {
  const variant = useObjectCardVariant()
  const [expanded, setExpanded] = useState(false)
  const { lead, rest } = splitSummary(text)
  if (!lead) return null
  const paragraphs = (expanded && rest ? text.trim() : lead).split(/\n\s*\n/)
  return (
    <div className={mergeClassNames('grid gap-2 text-study-text', variant === 'page' ? 'text-reading text-base/7' : 'text-style-body')}>
      {paragraphs.map((paragraph, index) => {
        if (index < paragraphs.length - 1 || !note) return <p key={index} className="text-pretty">{paragraph}</p>
        // The ⓘ sits beside the last paragraph rather than inside it: its card is a block.
        return (
          <div key={index} className="flex min-w-0 items-start gap-1 [&>div]:-my-1 [&>div]:shrink-0">
            <p className="min-w-0 text-pretty">{paragraph}</p>
            <InfoIcon label={note.label}>
              <div className="text-style-body text-pretty text-study-text">{note.content}</div>
            </InfoIcon>
          </div>
        )
      })}
      {rest ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="justify-self-start rounded-sm text-style-body text-study-accent-text underline decoration-study-accent/40 underline-offset-2 hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
        >
          {expanded ? 'Show less' : 'Read more'}
        </button>
      ) : null}
    </div>
  )
}

// --- actions -----------------------------------------------------------------------------

export const VISIBLE_OBJECT_ACTIONS = 3

export interface ObjectMenuItem {
  // Shown verbatim in the ⋯ menu, so it names its object when that helps ("Copy link").
  label: string
  onSelect: () => void
  disabled?: boolean
}

export interface ObjectActionsProperties {
  // The visible actions, in order (ObjectActionButton, AddToNoteButton). Only the first three
  // render: a card never shows more than three verbs side by side.
  children: ReactNode
  overflow?: readonly ObjectMenuItem[]
  // Accessible name of the ⋯ control ("More for Abraham").
  overflowLabel: string
}

export function ObjectActions({ children, overflow = [], overflowLabel }: ObjectActionsProperties) {
  const visible = Children.toArray(children).slice(0, VISIBLE_OBJECT_ACTIONS)
  if (visible.length === 0 && overflow.length === 0) return null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {visible}
      {overflow.length > 0 ? <ObjectOverflowMenu items={overflow} label={overflowLabel} /> : null}
    </div>
  )
}

export interface ObjectActionButtonProperties {
  // A fuller accessible name when the visible label is short ("Read Abraham's passages").
  accessibleLabel?: string
  disabled?: boolean
  // Said when the action cannot run, so a disabled control is never a mystery.
  disabledReason?: string
  icon?: ComponentType<SVGProps<SVGSVGElement>>
  label: string
  onSelect: () => void
  primary?: boolean
}

export function ObjectActionButton({ accessibleLabel, disabled = false, disabledReason, icon: Icon, label, onSelect, primary = false }: ObjectActionButtonProperties) {
  const reasonId = useId()
  return (
    <>
      <Button
        tone={primary ? 'primary' : 'secondary'}
        size="compact"
        disabled={disabled}
        aria-label={accessibleLabel}
        aria-describedby={disabled && disabledReason ? reasonId : undefined}
        title={disabled ? disabledReason : undefined}
        onClick={onSelect}
      >
        {Icon ? <Icon aria-hidden="true" className="size-4 shrink-0 fill-current" /> : null}
        {label}
      </Button>
      {disabled && disabledReason ? <span id={reasonId} className="sr-only">{disabledReason}</span> : null}
    </>
  )
}

// The ⋯ menu: the menu keyboard pattern (arrows, Home/End, Esc) the shared ActionRow uses.
export function ObjectOverflowMenu({ items, label }: { items: readonly ObjectMenuItem[]; label: string }) {
  const variant = useObjectCardVariant()
  const [open, setOpen] = useState(false)
  const wrapper = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menuId = useId()

  useEffect(() => {
    if (!open) return
    const menuItems = () => [...(wrapper.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled') ?? [])]
    menuItems()[0]?.focus()
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        trigger.current?.focus()
        return
      }
      if (event.key === 'Tab') {
        setOpen(false)
        return
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      const entries = menuItems()
      if (entries.length === 0) return
      event.preventDefault()
      const activeIndex = entries.findIndex((entry) => entry === document.activeElement)
      if (event.key === 'Home') entries[0].focus()
      else if (event.key === 'End') entries[entries.length - 1].focus()
      else if (event.key === 'ArrowDown') entries[(activeIndex + 1 + entries.length) % entries.length].focus()
      else entries[(activeIndex - 1 + entries.length) % entries.length].focus()
    }
    const handlePointer = (event: PointerEvent) => {
      if (wrapper.current && event.target instanceof Node && !wrapper.current.contains(event.target)) setOpen(false)
    }
    // Capture phase so Esc closes this menu before a surrounding panel treats it as "close".
    document.addEventListener('keydown', handleKey, true)
    document.addEventListener('pointerdown', handlePointer)
    return () => {
      document.removeEventListener('keydown', handleKey, true)
      document.removeEventListener('pointerdown', handlePointer)
    }
  }, [open])

  return (
    <div ref={wrapper} className="relative">
      <IconButton
        ref={trigger}
        label={label}
        size={variant === 'compact' ? 'compact' : 'regular'}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
      >
        <EllipsisHorizontalIcon aria-hidden="true" className="size-4 fill-current" />
      </IconButton>
      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          className="absolute end-0 top-full z-30 mt-1 grid min-w-48 gap-0.5 rounded-lg bg-study-overlay p-1 shadow-lg ring-1 ring-study-ink/10"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false)
                // Focus returns to ⋯ first; an item that moves focus (a new page) then wins.
                trigger.current?.focus()
                item.onSelect()
              }}
              className="min-h-11 rounded-md px-3 py-2 text-start text-style-body text-study-text hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent disabled:text-study-dim sm:min-h-9"
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

// --- sections ----------------------------------------------------------------------------

export interface ObjectSectionProperties {
  children: ReactNode
  // A collapsible section folds behind its heading (the shared Disclosure); a plain one is
  // always open.
  collapsible?: boolean
  count?: number
  defaultOpen?: boolean
  heading: string
  // A quiet control at the end of the heading row ("See all 51 connections").
  headingAction?: ReactNode
  // Lets the meta line jump here ("2 of your notes").
  id?: string
  // Remembers the reader's open/closed choice for this kind of section.
  storageKey?: string
}

export function ObjectSection({ children, collapsible = false, count, defaultOpen = false, heading, headingAction, id, storageKey }: ObjectSectionProperties) {
  const variant = useObjectCardVariant()
  if (collapsible) {
    return (
      <div id={id} tabIndex={id ? -1 : undefined} className="min-w-0 scroll-mt-4 focus:outline-none">
        <Disclosure heading={heading} count={count} defaultOpen={defaultOpen} storageKey={storageKey}>
          {children}
        </Disclosure>
      </div>
    )
  }
  return (
    <section
      id={id}
      tabIndex={id ? -1 : undefined}
      className={mergeClassNames(
        'grid min-w-0 scroll-mt-4 focus:outline-none',
        variant === 'page' ? 'gap-3 p-4' : 'gap-1.5 px-3 py-2',
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h3 className="text-style-section text-study-ink">
          {heading}
          {typeof count === 'number' ? <span className="text-study-muted tabular-nums"> ({count.toLocaleString('en-US')})</span> : null}
        </h3>
        {headingAction}
      </div>
      {children}
    </section>
  )
}

// A small caption inside a section ("Family", "Others").
export function ObjectSubheading({ children }: { children: ReactNode }) {
  return <h4 className="text-style-label">{children}</h4>
}

// One person, place, or passage row inside a section: the whole row is the control.
export function ObjectRowButton({ children, icon: Icon, onSelect, trailing }: {
  children: ReactNode
  icon?: ComponentType<SVGProps<SVGSVGElement>>
  onSelect: () => void
  trailing?: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-style-body text-study-text hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent sm:min-h-8"
    >
      {Icon ? <Icon aria-hidden="true" className="size-3.5 shrink-0 fill-study-faint" /> : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {trailing}
    </button>
  )
}

// --- sources & details -------------------------------------------------------------------

// Where everything on the card comes from: source titles verbatim, rights and attribution,
// name forms and ids, coordinates and how sure they are, and where sources differ. Always
// collapsed and always last, so the main card stays about the thing itself.
export function SourcesAndDetails({ children }: { children: ReactNode }) {
  return (
    <Disclosure heading="Sources & details">
      <div className="grid min-w-0 gap-5">{children}</div>
    </Disclosure>
  )
}

// A titled group inside Sources & details ("Name forms", "Location").
export function DetailGroup({ children, heading }: { children: ReactNode; heading: string }) {
  return (
    <div className="grid min-w-0 gap-2">
      <h4 className="text-style-label">{heading}</h4>
      {children}
    </div>
  )
}

export interface DetailRow {
  label: string
  value: ReactNode
}

// Label and value pairs ("Coordinates", "How sure"). Values wrap; ids break anywhere.
export function DetailRows({ rows }: { rows: readonly DetailRow[] }) {
  if (rows.length === 0) return null
  return (
    <dl className="grid min-w-0 grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-style-body">
      {rows.map((row, index) => (
        <div key={`${row.label}-${index}`} className="contents">
          <dt className="text-study-muted">{row.label}</dt>
          <dd className="min-w-0 text-pretty break-words text-study-text">{row.value}</dd>
        </div>
      ))}
    </dl>
  )
}

// One source, its title verbatim, with what kind of source it is, its date and its rights.
export function SourceRow({ note, source }: { note?: string; source: Provenance }) {
  const details = [note, source.kind, source.date].filter((part): part is string => Boolean(part))
  const displayLabel = source.label?.trim() && source.label !== source.url
    ? source.label
    : (source.url ? formatSiteLabel(source.url) : source.label)
  return (
    <div className="flex min-w-0 items-start gap-2">
      <GlobeAltIcon aria-hidden="true" className="size-4 h-lh shrink-0 fill-study-faint" />
      <div className="grid min-w-0 gap-0.5">
        <p className="text-style-body text-pretty break-words text-study-text">
          {source.url ? (
            <SourcePreviewLink
              href={source.url}
              title={displayLabel}
              description={[...details, source.rights ? `Rights: ${source.rights}` : null].filter(Boolean).join(' · ') || undefined}
              className="rounded-sm underline decoration-study-ink/20 underline-offset-2 hover:decoration-study-ink/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
            >
              {displayLabel}
              <ArrowTopRightOnSquareIcon aria-hidden="true" className="ml-1 inline size-3 fill-study-faint align-baseline" />
            </SourcePreviewLink>
          ) : displayLabel}
        </p>
        {details.length > 0 ? <p className="text-style-meta text-pretty">{details.join(' · ')}</p> : null}
        {source.rights ? <p className="text-style-meta text-pretty">Rights: {source.rights}</p> : null}
      </div>
    </div>
  )
}

// --- loading and failure -----------------------------------------------------------------

// The card's shape while its data loads: quiet bars where the name, meta line, summary and
// actions will be. Never a spinner.
export function ObjectCardSkeleton({ label = 'Loading', variant }: { label?: string; variant: ObjectCardVariant }) {
  const bar = 'animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none'
  return (
    <div
      role="status"
      aria-label={label}
      className={mergeClassNames(
        'grid min-w-0 content-start gap-3',
        variant === 'page' ? 'mx-auto w-full max-w-[44rem] px-4 py-6 sm:px-6 sm:py-8' : 'p-4',
      )}
    >
      <div className="flex items-center gap-4">
        {variant === 'page' ? <div className={mergeClassNames('size-16 shrink-0 rounded-full', bar)} /> : null}
        <div className="grid flex-1 gap-2">
          <div className={mergeClassNames('h-7 w-1/2', bar)} />
          <div className={mergeClassNames('h-4 w-5/6', bar)} />
        </div>
      </div>
      <div className={mergeClassNames('h-4 w-full', bar)} />
      <div className={mergeClassNames('h-4 w-11/12', bar)} />
      {/* Clipped rather than widening the card when a narrow panel cannot fit all three. */}
      <div className="flex min-w-0 gap-2 overflow-hidden">
        <div className={mergeClassNames('h-11 w-28 shrink-0', bar)} />
        <div className={mergeClassNames('h-11 w-28 shrink-0', bar)} />
        <div className={mergeClassNames('h-11 w-24 shrink-0', bar)} />
      </div>
      <div className={mergeClassNames('mt-2 h-24 w-full', bar)} />
    </div>
  )
}

// An honest failure with one way forward.
export function ObjectCardProblem({ message, onRetry, variant }: { message: string; onRetry?: () => void; variant: ObjectCardVariant }) {
  return (
    <div
      role="alert"
      className={mergeClassNames(
        'grid min-w-0 content-start justify-items-start gap-3',
        variant === 'page' ? 'mx-auto w-full max-w-[44rem] px-4 py-6 sm:px-6 sm:py-8' : 'p-4',
      )}
    >
      <p className="text-style-body text-pretty text-study-text">{message}</p>
      {onRetry ? <Button tone="secondary" size="compact" onClick={onRetry}>Try again</Button> : null}
    </div>
  )
}
