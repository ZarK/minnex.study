import { ChevronLeftIcon, ChevronRightIcon, ClockIcon, DocumentTextIcon, MapPinIcon } from '@heroicons/react/16/solid'
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'

import type { FeatureKind } from '../../../domain/notes'
import { featureSelection } from '../../../domain/object-ref'
import type { RealmBorderVersion, RealmReconciliation, WorldActivityTrace, WorldFeatureDetail, WorldRelatedItem, WorldSourceCredit } from '../../../domain/world-atlas'
import type { SettlementPortrait } from '../../../resources/world-settlement-art'
import { SourcePreviewLink } from '../../knowledge/SourcePreviewLink'
import { useShell } from '../../layout/shell-context'
import { mergeClassNames } from '../../merge-class-names'
import { AddToNoteButton } from '../../notes/AddToNoteButton'
import { featureItem } from '../../notes/capture'
import { copyAppLink } from '../../objects/copy-link'
import { splitSummary, yourNotesLabel } from '../../objects/object-card-model'
import {
  DetailGroup,
  DetailRows,
  ObjectActionButton,
  ObjectActions,
  ObjectCard,
  ObjectCardHead,
  ObjectCardProblem,
  ObjectCardSkeleton,
  ObjectMetaLine,
  ObjectMetaLink,
  ObjectRowButton,
  ObjectSection,
  ObjectSections,
  ObjectSummary,
  ObjectTitle,
  SourcesAndDetails,
  type DetailRow,
} from '../../objects/ObjectCard'
import { Button, CappedList, IconButton, PopoverCard } from '../../primitives'
import {
  bordersSteps,
  compactYearSpan,
  bordersWindow,
  featureSourceLinks,
  formatAgeBpRange,
  goToTimeYear,
  otherNames,
  sameNameWritten,
  installedSummary,
  isHistoricalRealm,
  mapObjectBadge,
  mapObjectKeyFacts,
  mapObjectMetaParts,
  placeStory,
  realmLifespan,
  summaryArticleUrl,
  type BordersStep,
  type KeyFact,
  type MapObjectRecord,
} from './cards/feature-card-model'
import { SeshatFactSheet } from './cards/SeshatFactSheet'
import { CardDrawing, DrawingThumbnail, SettlementCardHead, SettlementDrawing } from './cards/SettlementCardHead'
import { DIG_SITE_ART, landscapeArt, materialArtUrl, materialChips, siteKind } from './cards/card-art'
import { useArticleSummary, useFeatureNotes } from './cards/use-feature-card-data'
import { useSettlementPortrait } from './cards/use-settlement-portrait'
import { settlementPortraitDetails, settlementPortraitNote } from './settlement-portrait'
import { settlementIdentityText, settlementPopulationSummary, settlementSourceRecords, settlementValidityText } from './settlement-detail'
import { RecordedRulers } from './RecordedRulers'
import { formatHistoricalYear, normalizeHistoricalEraNotation } from './year-format'

export { normalizeHistoricalEraNotation }
import type { WorldMapSelectionCandidate } from './WorldMap'

// The card of anything drawn on the world map: a realm, a city, a notable place, a cluster of
// dated finds, a landscape. It follows the one object anatomy, so a realm reads like a person
// does: its name; one meta line ("Realm · 31 BCE – 394 CE · about 3.9 million km² in 48 CE")
// with an honest badge when the record is approximate; a short summary; Add to note and, when
// the year on screen is outside its time, a way to its time; then Key facts (for a realm the
// borders stepper too), the collapsed lists of related things, Your notes, and last of all
// Sources & details, collapsed, where the record's sources, notes on how sure it is, the fact
// sheet from Seshat (read only when opened), credits, and outside links live.

export interface WorldFeatureInspectorProperties {
  detail: WorldFeatureDetail | null
  loading: boolean
  problem: { code?: string; message: string } | null
  featureKind: FeatureKind
  featureId: string
  // The name the map already knows from the click, while the record loads.
  pendingName?: string | null
  // The name the reader chose it by (search's "Edo" for the city the map calls Tokyo): the
  // card's title, with today's name beneath when they differ.
  chosenName?: string | null
  year: number
  yearLabel: string
  // The ecoregion under the point a realm was chosen at.
  landscapeAtPoint?: { detail: WorldFeatureDetail | null; loading: boolean; problem: string | null }
  onExploreLandscapes?: () => void
  // The other realms drawn at the point a realm was chosen at.
  alsoHere?: readonly WorldMapSelectionCandidate[]
  onOpenAlsoHere?: (candidate: WorldMapSelectionCandidate) => void
  onOpenRelated?: (item: WorldRelatedItem) => void
  // Moves the year without touching the selection ("Go to 31 BCE").
  onGoToYear?: (year: number) => void
  // Steps a realm to its borders before or after the ones shown.
  onStepBorders?: (step: BordersStep) => void
  steppingBorders?: boolean
  // Following a realm through time: the timeline steps from one of its border maps to the next.
  followingRealm?: boolean
  onFollowRealm?: (versions: readonly RealmBorderVersion[] | null) => void
}

export function WorldFeatureInspector(properties: WorldFeatureInspectorProperties) {
  const { detail, loading, pendingName, problem } = properties
  if (problem && !loading) {
    return (
      <ObjectCardProblem
        variant="compact"
        message={problem.code === 'not-found' || problem.code === 'http-404'
          ? 'This is not on the map on this device any more.'
          : 'This could not be opened just now. Check the connection to the map and try again.'}
      />
    )
  }
  if (loading || !detail) return <ObjectCardSkeleton variant="compact" label={pendingName ? `Opening ${pendingName}` : 'Opening'} />
  return <MapObjectView {...properties} detail={detail} />
}

// Today's name of a city (or of the city a notable place of a city class is) shown under an
// older name; null when the title already is today's name written another way ("Cusco" and
// "Cuzco") or the record names no city today.
function chosenPresentName(detail: MapObjectRecord, title: string): string | null {
  if (detail.kind !== 'settlement' && detail.kind !== 'place') return null
  const modern = typeof detail.modernName === 'string' ? detail.modernName.trim() : ''
  if (!modern) return null
  return sameNameWritten(modern, title) ? null : modern
}

const linkClasses = 'rounded-sm text-study-accent-text underline decoration-study-accent/40 underline-offset-2 hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent'

function MapObjectView({
  alsoHere = [],
  chosenName = null,
  detail: record,
  featureId,
  featureKind,
  landscapeAtPoint,
  onExploreLandscapes,
  onGoToYear,
  onOpenAlsoHere,
  onOpenRelated,
  onStepBorders,
  steppingBorders = false,
  followingRealm = false,
  onFollowRealm,
  year,
  yearLabel,
}: WorldFeatureInspectorProperties & { detail: WorldFeatureDetail }) {
  const shell = useShell()
  const detail = record as MapObjectRecord
  const name = chosenName?.trim() || detail.name
  const presentName = chosenPresentName(detail, name)
  const notesSectionId = useId()
  const article = useArticleSummary(summaryArticleUrl(detail), shell.online)
  const notes = useFeatureNotes({ featureKind, featureId, label: name || featureId, year })
  // A city's card opens with a drawing of a typical settlement of its style and size that year,
  // when the installed art pack has a reviewed style for it.
  const drawnPlace = detail.kind === 'place' && (detail.placeClass === 'city' || detail.placeClass === 'site')
  const settlementId = detail.kind === 'settlement' ? (featureId.startsWith('settlement:') ? featureId : String(detail.id ?? ''))
    : drawnPlace ? String(detail.id ?? featureId) : null
  const { portrait } = useSettlementPortrait(settlementId || null, year)
  // A landscape or a group of finds opens with its own kind of drawing (card-art.ts).
  const headArt = detail.kind === 'biome' ? landscapeArt(detail.biomeId, detail.name, typeof detail.realm === 'string' ? detail.realm : null) : null
  const cityCard = detail.kind === 'settlement' || drawnPlace || headArt !== null || detail.kind === 'activity'

  const realm = isHistoricalRealm(detail)
  const metaParts = mapObjectMetaParts(detail, { year, yearLabel })
  const badge = mapObjectBadge(detail)
  // A group of finds shows what was dated as drawings in its own section (FindsSummary).
  // A group of finds shows what was dated and where in its own sections (FindsHead, FindSites).
  const facts = mapObjectKeyFacts(detail).filter((fact) => !(detail.kind === 'activity' && ['What was dated', 'Site', 'Sites'].includes(fact.label)))
  const borders = realm ? bordersWindow(detail) : null
  const steps = realm ? bordersSteps(detail) : { previous: null, next: null }
  const goToYear = goToTimeYear(detail, year)
  const story = placeStory(detail)
  const ownSummary = installedSummary(detail)
  const related = detail.related

  const jumpToNotes = () => {
    const section = document.getElementById(notesSectionId)
    if (!section) return
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    section.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' })
    section.focus({ preventScroll: true })
  }
  const copyLink = () => { void copyAppLink({ view: 'atlas', selection: featureSelection(featureKind, featureId), year }) }

  return (
    <ObjectCard variant="compact" label={name} className={cityCard ? SETTLEMENT_CARD_CLASS : undefined}>
      <ObjectCardHead>
        {detail.kind === 'settlement' ? (
          <SettlementCardHead detail={detail} name={name} portrait={portrait ?? null} year={year} />
        ) : portrait ? <SettlementDrawing portrait={portrait} />
          : detail.kind === 'activity' ? <FindsHead detail={detail} />
          : headArt ? <CardDrawing image={headArt} caption={headArt.caption} /> : null}
        {detail.kind === 'settlement' ? null : <ObjectTitle name={name} aliases={otherNames(detail, name)}>
          {presentName ? <p className="text-style-body text-pretty text-study-text">Now {presentName}</p> : null}
          <ObjectMetaLine parts={metaParts} badges={badge ? <NoteBadge label={badge.label} note={badge.note} /> : null}>
            {notes.notes.length > 0 ? <ObjectMetaLink onSelect={jumpToNotes}>{yourNotesLabel(notes.notes.length)}</ObjectMetaLink> : null}
          </ObjectMetaLine>
        </ObjectTitle>}
        {article.text ? (
          <ArticleLead text={article.text} href={summaryArticleUrl(detail) ?? ''} />
        ) : article.loading && !ownSummary ? (
          <div aria-hidden="true" className="grid gap-1.5">
            <div className="h-4 w-full animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />
            <div className="h-4 w-4/5 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />
          </div>
        ) : ownSummary ? (
          <ObjectSummary text={ownSummary} />
        ) : null}
        <ObjectActions overflowLabel={`More for ${name}`} overflow={[{ label: 'Copy link', onSelect: copyLink }]}>
          <AddToNoteButton
            key="add-to-note"
            tone="primary"
            size="compact"
            newNoteTitle={name}
            items={[featureItem({ featureKind, featureId, name, year })]}
          />
          {goToYear !== null && onGoToYear ? (
            <ObjectActionButton
              key="go-to-time"
              icon={ClockIcon}
              label={`Go to ${formatHistoricalYear(goToYear)}`}
              accessibleLabel={`Go to ${formatHistoricalYear(goToYear)}, when ${name} is on the map`}
              onSelect={() => onGoToYear(goToYear)}
            />
          ) : null}
        </ObjectActions>
      </ObjectCardHead>

      <ObjectSections>
        <FindsSummary detail={detail} />
        <FindSites detail={detail} />
        {realm && (borders || (detail.borderVersions && detail.borderVersions.length > 0)) ? (
          <RealmThroughTimeSection
            borders={borders}
            busy={steppingBorders}
            facts={facts}
            following={followingRealm}
            name={name}
            next={steps.next}
            onFollow={onFollowRealm}
            onOpenRelated={onOpenRelated}
            onStep={onStepBorders}
            previous={steps.previous}
            selectedId={String(detail.id ?? featureId)}
            versions={detail.borderVersions ?? []}
            year={year}
          />
        ) : (facts.length > 0 && detail.kind !== 'settlement') || borders ? (
          <ObjectSection heading="Key facts">
            {facts.length > 0 && detail.kind !== 'settlement' ? <KeyFacts facts={facts} onOpenRelated={onOpenRelated} /> : null}
            {borders ? (
              <BordersStepper
                label={borders.label}
                previous={steps.previous}
                next={steps.next}
                busy={steppingBorders}
                onStep={onStepBorders}
              />
            ) : null}
          </ObjectSection>
        ) : null}
        {realm ? <RecordedRulers name={detail.name} otherNames={detail.otherNames} links={detail.links} year={year} /> : null}

        <HistoricalContinuitySection
          precededBy={related?.precededBy}
          succeededBy={related?.succeededBy}
          onOpenRelated={onOpenRelated}
        />

        <RelatedSection heading="Places here" items={related?.places} storageKey="world-related-places-here" onOpenRelated={onOpenRelated} />
        <RelatedSection
          heading={borders ? `Neighbours in ${borders.label}` : 'Neighbours'}
          items={related?.nearbyRealms}
          storageKey="world-related-neighbours"
          onOpenRelated={onOpenRelated}
        />
        <AlsoHere candidates={alsoHere} onOpen={onOpenAlsoHere} />
        {story.modernLine ? (
          // A living place wears the right description for the year (mockup 32): its
          // historical identity leads and the modern administrative line waits one fold away.
          <ObjectSection heading="In this area today" collapsible storageKey="world-place-today">
            <p className="text-style-body text-pretty text-study-text">{story.modernLine}</p>
          </ObjectSection>
        ) : null}

        {notes.notes.length > 0 || notes.failed ? (
          <ObjectSection id={notesSectionId} heading="Your notes" count={notes.notes.length || undefined}>
            {notes.notes.length > 0 ? (
              <ul role="list" className="grid min-w-0 gap-0.5">
                {notes.notes.map((note) => (
                  <li key={note.noteId}>
                    <ObjectRowButton icon={DocumentTextIcon} onSelect={() => shell.openNoteMode(note.noteId)}>
                      {note.title.trim() || 'Untitled note'}
                    </ObjectRowButton>
                  </li>
                ))}
              </ul>
            ) : null}
            {notes.failed ? (
              <div role="alert" className="flex flex-wrap items-center gap-2">
                <p className="text-style-body text-pretty text-study-muted">Your notes could not be read just now.</p>
                <Button tone="ghost" size="compact" onClick={notes.retry}>Try again</Button>
              </div>
            ) : null}
          </ObjectSection>
        ) : null}

        <MapObjectSources
          detail={detail}
          portrait={portrait ? { portrait, placeName: name, year } : null}
          landscapeAtPoint={realm ? landscapeAtPoint : undefined}
          onExploreLandscapes={onExploreLandscapes}
        />
      </ObjectSections>
    </ObjectCard>
  )
}

// A city's card stands on the panel as its own light card, as the settlement design draws it.
const SETTLEMENT_CARD_CLASS = 'm-3 rounded-xl bg-study-card shadow-md inset-ring inset-ring-study-ink/10'

// The opening lines of the article the record links, clamped to 3 compact lines in the
// side pane with "Read more" opening the full article in the preview modal.
function ArticleLead({ href, text }: { href: string; text: string }) {
  const { lead } = splitSummary(normalizeHistoricalEraNotation(text))
  if (!lead) return null
  return (
    <div className="grid gap-0.5 text-[12.5px] leading-[1.38] text-study-text">
      <p className="line-clamp-3 text-pretty">{lead}</p>
      <p className="text-[11.5px] leading-tight text-study-muted">
        From Wikipedia ·{' '}
        <SourcePreviewLink href={href} className={linkClasses}>Read more</SourcePreviewLink>
      </p>
    </div>
  )
}

// A small exception badge on the meta line ("Approximate") that opens the note behind it.
function NoteBadge({ label, note }: { label: string; note: string }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <PopoverCard
      align="start"
      label={`${label}: how sure this is`}
      open={open}
      onClose={close}
      trigger={(
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="inline-flex min-h-5 items-center rounded bg-study-warning/12 px-1.5 text-[11px] leading-none font-medium text-study-warning-text inset-ring inset-ring-study-warning/20 hover:bg-study-warning/18 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
        >
          {label}
        </button>
      )}
    >
      <p className="text-style-body text-pretty text-study-text">{note}</p>
    </PopoverCard>
  )
}

function KeyFacts({ facts, onOpenRelated }: { facts: readonly KeyFact[]; onOpenRelated?: (item: WorldRelatedItem) => void }) {
  return (
    <dl className="grid min-w-0 gap-2.5">
      {facts.map((fact) => (
        <div key={fact.label} className="grid min-w-0 gap-0.5">
          <dt className="text-style-meta">{fact.label}</dt>
          <dd className={mergeClassNames('text-style-body text-pretty break-words text-study-text', fact.numeric && 'tabular-nums')}>
            {fact.items && fact.items.length > 0 ? (
              fact.items.map((item, index) => (
                <span key={item.id ?? `${item.name}-${index}`}>
                  {index > 0 ? ', ' : null}
                  {item.id && onOpenRelated ? (
                    <button type="button" onClick={() => onOpenRelated(item)} className={linkClasses}>{item.name}</button>
                  ) : item.name}
                </span>
              ))
            ) : fact.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

// The stepper arrow the reader just used, so the card for the next borders (which replaces this
// one once it loads) puts keyboard focus back on the same arrow. A step that finds no other
// borders replaces nothing, so the request lapses after a few seconds.
let stepperFocusAfterLoad: { direction: 'previous' | 'next'; at: number } | null = null
const STEPPER_FOCUS_WINDOW_MS = 4000

// "◀ Borders shown: 43–50 CE ▶": the realm's borders change over its life, and each step moves
// to the borders right before or after these, with the year to match.
// How the realm checks treated a realm's record, in plain words (realm-reconciliation.mjs).
const REALM_CAVEAT_TEXT: Readonly<Record<string, string>> = {
  'source-id-is-a-person': 'The border source linked this realm to a person on Wikidata; that link is not used.',
  'source-id-does-not-match': 'The border source linked this realm to a different Wikidata item; that link is not used.',
  'outside-realm-lifetime-unconfirmed': 'These borders are drawn outside the years Wikidata gives this realm, and no other source settles it.',
  'before-realm-lifetime': 'These borders are drawn before the year Wikidata gives for this realm’s beginning.',
  'dates-disputed-sources-differ': 'Wikidata gives this realm other years; OpenHistoricalMap agrees with the borders shown.',
  'a-ruling-family': 'The border source names a ruling family here; Wikidata records it as a family, not a state. The borders are the lands it ruled.',
}

function RealmChecks({ name, reconciliation }: { name: string; reconciliation: RealmReconciliation }) {
  const lines: string[] = []
  if (reconciliation.caveats.includes('ruling-family-shown-as-its-realm') && reconciliation.sourceName) {
    lines.push(`The border source names the ruling family here, ${reconciliation.sourceName}. A family is not a state, so the map shows the realm it ruled, ${name}.`)
  } else if (reconciliation.nameBasis === 'openhistoricalmap' && reconciliation.sourceName && reconciliation.sourceName !== name) {
    lines.push(`The border source calls this ${reconciliation.sourceName}, but that realm had ended by these years. OpenHistoricalMap shows ${name} here then, so the map uses that name.`)
  }
  const identity = {
    'source-confirmed': 'Its identity is confirmed by Wikidata.',
    'wikidata-article': 'Its identity comes from its own Wikipedia article on Wikidata.',
    'wikidata-name': 'Its identity comes from the one Wikidata realm of this name and years.',
    'same-realm': 'Its identity is the one the rest of this realm’s years share.',
    'part-of': 'Its identity is that of the realm the border source says it is part of.',
    openhistoricalmap: 'Its identity comes from OpenHistoricalMap, which draws the same realm here.',
    none: 'No Wikidata item could be confirmed for it.',
  }[reconciliation.idBasis]
  if (identity) lines.push(identity)
  for (const caveat of reconciliation.caveats) {
    const text = REALM_CAVEAT_TEXT[caveat]
    if (text) lines.push(text)
  }
  const comparison = {
    agrees: 'OpenHistoricalMap draws the same realm here in these years.',
    differs: 'OpenHistoricalMap draws another realm here in these years, often an overlord, a colony or a neighbouring reading of the borders.',
    'no-majority': 'OpenHistoricalMap has no border here for these years.',
  }[reconciliation.openHistoricalMap as 'agrees' | 'differs' | 'no-majority']
  if (comparison) lines.push(comparison)
  return (
    <DetailGroup heading="How this realm was checked">
      <ul role="list" className="grid gap-1.5">
        {lines.map((line) => <li key={line} className="text-style-body text-pretty text-study-text">{line}</li>)}
      </ul>
    </DetailGroup>
  )
}

// Unified compact section for historical realms: inline key facts (exact area, capital,
// membership), the Borders shown stepper, the segmented Through time bar, and a compact
// inline Follow toggle on the heading row.
function RealmThroughTimeSection({
  borders,
  busy,
  facts,
  following,
  name,
  next,
  onFollow,
  onOpenRelated,
  onStep,
  previous,
  selectedId,
  versions,
  year,
}: {
  borders: { label: string } | null
  busy: boolean
  facts: readonly KeyFact[]
  following: boolean
  name: string
  next: BordersStep | null
  onFollow?: (versions: readonly RealmBorderVersion[] | null) => void
  onOpenRelated?: (item: WorldRelatedItem) => void
  onStep?: (step: BordersStep) => void
  previous: BordersStep | null
  selectedId: string
  versions: readonly RealmBorderVersion[]
  year: number
}) {
  const hasVersions = versions.length > 0
  const first = hasVersions ? versions[0].startYear : null
  const last = hasVersions ? Math.max(...versions.map((version) => version.endYear)) : null
  const span = first !== null && last !== null ? Math.max(1, last - first + 1) : 1
  const at = (value: number) => (first !== null ? ((value - first) / span) * 100 : 0)
  const yearShown = first !== null && last !== null && year >= first && year <= last

  const followButton = onFollow && versions.length > 1 ? (
    <Button
      tone={following ? 'primary' : 'secondary'}
      size="tight"
      aria-pressed={following}
      title={following ? 'The timeline steps from one border map to the next.' : `Step the timeline through ${name}'s border maps.`}
      onClick={() => onFollow(following ? null : versions)}
      className="whitespace-nowrap"
    >
      {following ? 'Following' : 'Follow'}
    </Button>
  ) : null

  return (
    <ObjectSection heading="Through time" headingAction={followButton}>
      {facts.length > 0 ? (
        <dl className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-[12px] leading-tight">
          {facts.map((fact) => (
            <div key={fact.label} className="inline-flex min-w-0 flex-wrap items-baseline gap-1">
              <dt className="text-study-muted">{fact.label}:</dt>
              <dd className={mergeClassNames('text-study-text', fact.numeric && 'tabular-nums font-medium')}>
                {fact.items && fact.items.length > 0 ? (
                  fact.items.map((item, index) => (
                    <span key={item.id ?? `${item.name}-${index}`}>
                      {index > 0 ? ', ' : null}
                      {item.id && onOpenRelated ? (
                        <button type="button" onClick={() => onOpenRelated(item)} className={linkClasses}>{item.name}</button>
                      ) : item.name}
                    </span>
                  ))
                ) : fact.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {borders ? (
        <BordersStepper
          label={borders.label}
          previous={previous}
          next={next}
          busy={busy}
          onStep={onStep}
        />
      ) : null}
      {hasVersions && first !== null && last !== null ? (
        <div className="grid gap-0.5">
          <div role="group" aria-label={`${name}'s border maps, ${formatHistoricalYear(first)} to ${formatHistoricalYear(last)}`} className="relative h-5 rounded-md bg-study-ink/5 inset-ring inset-ring-study-ink/10">
            {versions.map((version) => {
              const selected = version.id === selectedId
              const label = compactYearSpan(version.startYear, version.endYear)
              return (
                <button
                  key={version.id}
                  type="button"
                  disabled={busy || !onStep}
                  aria-pressed={selected}
                  aria-label={`Borders of ${label}`}
                  data-quick-hover={`Borders of ${label}`}
                  data-quick-hover-detail={selected ? 'Shown now' : 'Choose to show these borders'}
                  onClick={() => onStep?.({ year: version.startYear, featureId: version.id })}
                  style={{ left: `${at(version.startYear)}%`, width: `max(4px, calc(${((version.endYear - version.startYear + 1) / span) * 100}% - 2px))` }}
                  className={mergeClassNames(
                    'absolute inset-y-0.5 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-study-accent disabled:cursor-default',
                    selected ? 'bg-study-accent' : 'bg-study-ink/25 hover:bg-study-ink/45',
                  )}
                />
              )
            })}
            {yearShown ? (
              <span aria-hidden="true" style={{ left: `${at(year)}%` }} className="pointer-events-none absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-study-ink" />
            ) : null}
          </div>
          <div className="flex items-baseline justify-between gap-2 text-[11px] leading-tight tabular-nums text-study-muted">
            <span>{formatHistoricalYear(first)}</span>
            <span>{versions.length === 1 ? '1 border map' : `${versions.length} border maps`}</span>
            <span>{formatHistoricalYear(last)}</span>
          </div>
        </div>
      ) : null}
    </ObjectSection>
  )
}

function BordersStepper({ busy, label, next, onStep, previous }: {
  busy: boolean
  label: string
  next: BordersStep | null
  onStep?: (step: BordersStep) => void
  previous: BordersStep | null
}) {
  const previousButton = useRef<HTMLButtonElement>(null)
  const nextButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const request = stepperFocusAfterLoad
    stepperFocusAfterLoad = null
    const direction = request && Date.now() - request.at < STEPPER_FOCUS_WINDOW_MS ? request.direction : null
    if (direction === 'previous') (previous ? previousButton : nextButton).current?.focus()
    else if (direction === 'next') (next ? nextButton : previousButton).current?.focus()
    // Only the first render of a new card takes focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!previous && !next) {
    return <p className="text-style-meta font-medium tabular-nums text-study-text">Borders shown: {label}</p>
  }
  const step = (direction: 'previous' | 'next', target: BordersStep | null) => {
    if (!target || !onStep) return
    stepperFocusAfterLoad = { direction, at: Date.now() }
    onStep(target)
  }
  return (
    <div role="group" aria-label="Borders shown" aria-busy={busy || undefined} className="flex min-w-0 items-center gap-1 rounded-lg bg-study-ink/3 inset-ring inset-ring-study-ink/8">
      <IconButton
        ref={previousButton}
        size="compact"
        label={previous ? `Show the borders before ${label}` : 'These are the earliest borders on the map'}
        title={previous ? 'Earlier borders' : 'These are the earliest borders on the map'}
        disabled={!previous || busy || !onStep}
        onClick={() => step('previous', previous)}
        className="shrink-0"
      >
        <ChevronLeftIcon aria-hidden="true" className="size-3.5 fill-current" />
      </IconButton>
      <p className="min-w-0 flex-1 text-center text-[12px] leading-tight font-medium text-balance tabular-nums text-study-text">
        Borders shown: {label}
      </p>
      <IconButton
        ref={nextButton}
        size="compact"
        label={next ? `Show the borders after ${label}` : 'These are the latest borders on the map'}
        title={next ? 'Later borders' : 'These are the latest borders on the map'}
        disabled={!next || busy || !onStep}
        onClick={() => step('next', next)}
        className="shrink-0"
      >
        <ChevronRightIcon aria-hidden="true" className="size-3.5 fill-current" />
      </IconButton>
    </div>
  )
}

function HistoricalContinuitySection({ precededBy, succeededBy, onOpenRelated }: {
  precededBy?: readonly WorldRelatedItem[]
  succeededBy?: readonly WorldRelatedItem[]
  onOpenRelated?: (item: WorldRelatedItem) => void
}) {
  const hasPreceded = Boolean(precededBy && precededBy.length > 0)
  const hasSucceeded = Boolean(succeededBy && succeededBy.length > 0)
  if (!hasPreceded && !hasSucceeded) return null
  const renderList = (items: readonly WorldRelatedItem[], direction: 'preceded' | 'succeeded') => (
    <ul role="list" className="grid min-w-0 gap-0">
      {items.map((item) => {
        const key = `${direction}:${item.id ?? 'year'}:${item.name}:${item.detail ?? ''}`
        const fallbackYear = typeof item.year === 'number'
          ? item.year
          : direction === 'preceded'
            ? (typeof item.endYear === 'number' ? item.endYear : typeof item.startYear === 'number' ? item.startYear : null)
            : (typeof item.startYear === 'number' ? item.startYear : typeof item.endYear === 'number' ? item.endYear : null)
        const navigable = Boolean(onOpenRelated && (item.id || fallbackYear !== null))
        const targetItem = fallbackYear !== null && typeof item.year !== 'number'
          ? { ...item, year: fallbackYear }
          : item
        const lines = (
          <>
            <span className="block text-[12.5px] leading-tight text-pretty break-words text-study-ink">{item.name}</span>
            {item.detail ? <span className="block text-[11px] leading-tight tabular-nums text-pretty break-words text-study-muted">{item.detail}</span> : null}
          </>
        )
        return (
          <li key={key}>
            {navigable ? (
              <button
                type="button"
                data-continuity-direction={direction}
                onClick={() => onOpenRelated!(targetItem)}
                className="flex min-h-6 w-full min-w-0 items-start gap-1.5 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent"
              >
                {direction === 'preceded'
                  ? <ChevronLeftIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 fill-study-faint" />
                  : <ChevronRightIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 fill-study-faint" />}
                <span className="min-w-0 flex-1">{lines}</span>
              </button>
            ) : (
              <p className="min-w-0 px-1.5 py-0.5 pl-6.5">{lines}</p>
            )}
          </li>
        )
      })}
    </ul>
  )
  return (
    <ObjectSection heading="Historical continuity">
      <div className="grid min-w-0 gap-1">
        {hasPreceded ? (
          <div className="grid min-w-0 gap-0.5">
            <h4 className="text-[11px] leading-tight font-medium text-study-muted">Preceded by</h4>
            {renderList(precededBy!, 'preceded')}
          </div>
        ) : null}
        {hasSucceeded ? (
          <div className="grid min-w-0 gap-0.5">
            <h4 className="text-[11px] leading-tight font-medium text-study-muted">Succeeded by</h4>
            {renderList(succeededBy!, 'succeeded')}
          </div>
        ) : null}
      </div>
    </ObjectSection>
  )
}

function RelatedSection({ heading, items, onOpenRelated, storageKey }: {
  heading: string
  items: readonly WorldRelatedItem[] | undefined
  onOpenRelated?: (item: WorldRelatedItem) => void
  storageKey: string
}) {
  if (!items?.length) return null
  return (
    <ObjectSection heading={heading} count={items.length} collapsible storageKey={storageKey}>
      <CappedList
        items={items}
        itemsLabel={heading.toLowerCase()}
        className="gap-0.5"
        renderItem={(item) => {
          const key = item.id ?? `${item.kind}:${item.name}:${item.detail ?? ''}`
          const text = item.role ? `${item.role}: ${item.name}` : item.name
          const lines = (
            <>
              <span className="block text-style-body text-pretty break-words text-study-ink">{text}</span>
              {item.detail ? <span className="block text-style-meta text-pretty break-words">{item.detail}</span> : null}
            </>
          )
          return item.id && onOpenRelated ? (
            <button
              key={key}
              type="button"
              onClick={() => onOpenRelated(item)}
              className="flex min-h-11 w-full min-w-0 items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent sm:min-h-8"
            >
              <MapPinIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 fill-study-faint" />
              <span className="min-w-0 flex-1">{lines}</span>
            </button>
          ) : (
            <p key={key} className="min-w-0 px-2 py-1.5 pl-7.5">{lines}</p>
          )
        }}
      />
    </ObjectSection>
  )
}

// The other realms drawn where the reader clicked (overlapping claims, a realm inside an
// empire), one choice each.
function AlsoHere({ candidates, onOpen }: { candidates: readonly WorldMapSelectionCandidate[]; onOpen?: (candidate: WorldMapSelectionCandidate) => void }) {
  if (candidates.length === 0) return null
  return (
    <ObjectSection heading="Other realms here" count={candidates.length} collapsible storageKey="world-related-also-here">
      <ul role="list" className="grid gap-0.5">
        {candidates.map((candidate) => {
          const name = typeof candidate.properties.name === 'string' ? candidate.properties.name : 'Historical realm'
          return (
            <li key={candidate.id}>
              <ObjectRowButton icon={MapPinIcon} onSelect={() => onOpen?.(candidate)}>{name}</ObjectRowButton>
            </li>
          )
        })}
      </ul>
    </ObjectSection>
  )
}

// --- sources & details ------------------------------------------------------------------------

function aboutHeading(detail: WorldFeatureDetail): string {
  if (isHistoricalRealm(detail)) return 'About these borders'
  if (detail.kind === 'place') return 'About the dates'
  if (detail.kind === 'river-name' || detail.kind === 'water-name') return 'About the name'
  return 'How sure this is'
}

function MapObjectSources({ detail, landscapeAtPoint, onExploreLandscapes, portrait = null }: {
  detail: MapObjectRecord
  portrait?: { portrait: SettlementPortrait; placeName: string; year: number } | null
  landscapeAtPoint?: WorldFeatureInspectorProperties['landscapeAtPoint']
  onExploreLandscapes?: () => void
}) {
  const shell = useShell()
  const credits: readonly WorldSourceCredit[] = detail.credits ?? (detail.credit ? [detail.credit] : [])
  const links = featureSourceLinks(detail)
  const lifespan = realmLifespan(detail)
  const borders = isHistoricalRealm(detail) ? bordersWindow(detail) : null
  const identifiers = detail.kind === 'settlement' ? settlementIdentityText(detail) : []
  const sourceRecords = detail.kind === 'settlement' ? settlementSourceRecords(detail) : []
  const seshat = typeof detail.links?.seshat === 'string' && detail.links.seshat !== '' ? detail.links.seshat : null

  const recordRows: DetailRow[] = []
  if (borders) recordRows.push({ label: 'These borders', value: borders.label })
  if (borders && lifespan) recordRows.push({ label: 'On the map', value: `${lifespan.label}, across every set of borders` })
  if (detail.kind === 'settlement') {
    const validity = settlementValidityText(detail)
    if (validity) recordRows.push({ label: 'Settlement dates', value: validity })
    const basis = detail.rankBasis ?? settlementPopulationSummary(detail)?.basis ?? null
    if (basis) recordRows.push({ label: 'Rank basis', value: basis })
  }
  if (detail.kind === 'place' || detail.kind === 'settlement') {
    const longitude = detail.location?.longitude
    const latitude = detail.location?.latitude
    if (typeof longitude === 'number' && typeof latitude === 'number') {
      recordRows.push({ label: 'Coordinates', value: <span className="tabular-nums">{formatCoordinates(longitude, latitude)}</span> })
    }
  }
  if (detail.kind === 'activity' && detail.ageBp) recordRows.push({ label: 'Radiocarbon age', value: formatAgeBpRange(detail.ageBp) })
  if (detail.kind === 'landuse' && detail.period && 'sourceLabel' in detail.period && typeof detail.period.sourceLabel === 'string') {
    recordRows.push({ label: 'Source map', value: detail.period.sourceLabel })
  }

  return (
    <SourcesAndDetails>
      {detail.about?.note ? (
        <DetailGroup heading={aboutHeading(detail)}>
          {detail.about.exactness && detail.about.exactness !== 'Approximate' && detail.about.exactness !== 'Debated' ? (
            <p className="text-style-body font-medium text-study-text">{detail.about.exactness}</p>
          ) : null}
          <p className="text-style-body text-pretty text-study-text">{detail.about.note}</p>
        </DetailGroup>
      ) : null}

      {recordRows.length > 0 ? (
        <DetailGroup heading="This record">
          <DetailRows rows={recordRows} />
        </DetailGroup>
      ) : null}

      {detail.reconciliation ? <RealmChecks reconciliation={detail.reconciliation} name={detail.name} /> : null}

      {landscapeAtPoint ? <LandscapeAtPoint state={landscapeAtPoint} onExploreLandscapes={onExploreLandscapes} /> : null}

      {portrait ? <PortraitDetails {...portrait} /> : null}

      {seshat ? <SeshatFactSheet href={seshat} online={shell.online} /> : null}

      <ActivityTraces detail={detail} />
      <ActivitySources detail={detail} />

      {credits.length > 0 || identifiers.length > 0 || sourceRecords.length > 0 ? (
        <CreditsSection credits={credits} identifiers={identifiers} sourceRecords={sourceRecords} />
      ) : null}

      {links.length > 0 ? (
        <DetailGroup heading="Read more">
          <ul role="list" className="grid gap-1.5">
            {links.map((link) => (
              <li key={link.href}>
                <SourcePreviewLink href={link.href} className={mergeClassNames('text-style-body', linkClasses)}>{link.label}</SourcePreviewLink>
              </li>
            ))}
          </ul>
        </DetailGroup>
      ) : null}
    </SourcesAndDetails>
  )
}

// The drawing at the top of a city's card: its style and why, the size drawn and why, how sure
// the art pack's review is, and the sources it draws on with their terms.
function PortraitDetails({ placeName, portrait, year }: { placeName: string; portrait: SettlementPortrait; year: number }) {
  const note = settlementPortraitNote(portrait)
  return (
    <DetailGroup heading="The illustration">
      <DetailRows rows={settlementPortraitDetails(portrait, placeName, year)} />
      {note ? <p className="text-style-body text-pretty text-study-text">{note}</p> : null}
      {portrait.sources.length > 0 ? (
        <ul className="grid gap-1.5">
          {portrait.sources.map((source) => (
            <li key={source.id} className="grid gap-0.5 text-style-meta">
              <span className="text-pretty break-words text-study-text">
                {source.url ? (
                  <SourcePreviewLink
                    href={source.url}
                    title={source.name}
                    description={[source.rights, source.attribution].filter(Boolean).join(' · ') || undefined}
                    className={linkClasses}
                  >
                    {source.name}
                  </SourcePreviewLink>
                ) : source.name}
              </span>
              <span className="text-pretty">
                {source.licenseUrl ? (
                  <SourcePreviewLink
                    href={source.licenseUrl}
                    title={source.rights}
                    description={source.name}
                    className={linkClasses}
                  >
                    {source.rights}
                  </SourcePreviewLink>
                ) : source.rights}
                {source.attribution ? ` · ${source.attribution}` : ''}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </DetailGroup>
  )
}

function formatCoordinates(longitude: number, latitude: number): string {
  return `${Math.abs(latitude).toFixed(2)}°${latitude >= 0 ? 'N' : 'S'}, ${Math.abs(longitude).toFixed(2)}°${longitude >= 0 ? 'E' : 'W'}`
}

// The ecoregion under the point a realm was chosen at: today's landscape, offered as context
// for the place, never as the vegetation of the realm's own time.
function LandscapeAtPoint({ onExploreLandscapes, state }: {
  onExploreLandscapes?: () => void
  state: NonNullable<WorldFeatureInspectorProperties['landscapeAtPoint']>
}) {
  const heading = state.detail ? `Landscape at this point · ${state.detail.name}` : 'Landscape at this point'
  return (
    <DetailGroup heading={heading}>
      {state.loading ? (
        <p role="status" className="text-style-body text-study-muted">Looking at the landscape…</p>
      ) : state.detail ? (
        <div className="grid gap-2">
          <DetailRows rows={[
            ...(state.detail.biome ? [{ label: 'Biome', value: state.detail.biome }] : []),
            ...(state.detail.realm ? [{ label: 'Biogeographic realm', value: state.detail.realm }] : []),
          ]} />
          <p className="text-style-body text-pretty text-study-text">
            Today’s landscape character. It is context for this place, not a reconstruction of past vegetation.
          </p>
          {(state.detail.credits ?? (state.detail.credit ? [state.detail.credit] : [])).map((credit) => (
            <p key={credit.id} className="text-style-meta text-pretty">Source: {credit.label} · {credit.license}</p>
          ))}
          {onExploreLandscapes ? (
            <Button size="compact" tone="secondary" className="justify-self-start" onClick={onExploreLandscapes}>
              Explore landscapes on map
            </Button>
          ) : null}
        </div>
      ) : state.problem ? (
        <p role="status" className="text-style-meta text-pretty">{state.problem}</p>
      ) : (
        <p className="text-style-meta text-pretty">No ecoregion is recorded at this point.</p>
      )}
    </DetailGroup>
  )
}

function formatTraceAge(trace: WorldActivityTrace): string | null {
  if (!Number.isFinite(trace.ageBp ?? NaN)) return null
  const age = `${Math.round(trace.ageBp as number).toLocaleString('en-US')} BP`
  return Number.isFinite(trace.ageError ?? NaN) ? `${age} ± ${Math.round(trace.ageError as number).toLocaleString('en-US')}` : age
}

// What a group of finds is about, at the top of its card: the things that were dated, drawn
// large (the M1 materials), with how many of the listed samples each was, and the source's own
// words for any material without a drawing. Without any recorded material the card opens with
// the archaeological site instead.
function FindsHead({ detail }: { detail: WorldFeatureDetail }) {
  const traces = detail.traces ?? []
  const { chips, other } = materialChips(detail.materials ?? [], traces.map((trace) => trace.material))
  if (chips.length === 0 && other.length === 0) return <CardDrawing image={DIG_SITE_ART} caption={DIG_SITE_ART.caption} />
  const shown = chips.slice(0, 4)
  return (
    <section aria-label="What was found" className="grid gap-2">
      {shown.length > 0 ? (
        <ul role="list" className={mergeClassNames('grid gap-2', shown.length === 1 ? 'grid-cols-1' : 'grid-cols-2')}>
          {shown.map((chip) => (
            <li key={chip.id} data-quick-hover={chip.label} data-quick-hover-detail={`Recorded as ${chip.recorded.join(', ')}`} data-quick-hover-image={chip.url} className="grid justify-items-center gap-1 rounded-lg bg-study-base/60 p-2 inset-ring inset-ring-study-ink/10">
              <img src={chip.url} alt="" width={384} height={384} className={mergeClassNames('aspect-square w-full object-contain', shown.length === 1 ? 'max-w-56' : 'max-w-36')} />
              <span className="text-center text-style-body font-medium text-study-ink">{chip.label}</span>
              {chip.samples > 0 ? (
                <span className="text-style-meta tabular-nums text-study-muted">{chip.samples.toLocaleString('en-US')} {chip.samples === 1 ? 'sample' : 'samples'}</span>
              ) : null}
              <span className="sr-only">Recorded as {chip.recorded.join(', ')}.</span>
            </li>
          ))}
        </ul>
      ) : null}
      {chips.length > shown.length || other.length > 0 ? (
        <p className="text-style-meta text-pretty text-study-text">
          Also dated from {[...chips.slice(shown.length).map((chip) => chip.label.toLowerCase()), ...other].join(', ')}.
        </p>
      ) : null}
      <p className="text-style-meta text-study-muted">Illustrations of the kinds of material dated</p>
    </section>
  )
}

// When a group's samples were dated, as a strip of ticks across the years they span (the
// sample rows in Sources & details are its structured equal).
function FindsSummary({ detail }: { detail: WorldFeatureDetail }) {
  if (detail.kind !== 'activity') return null
  const traces = detail.traces ?? []
  const range = detail.calendarRange ?? null
  const samples = traces.filter((trace): trace is WorldActivityTrace & { calendarYear: number } => Number.isFinite(trace.calendarYear ?? NaN))
  const totalCount = detail.count ?? traces.length
  if (!range || range.endYear <= range.startYear || samples.length < 2) return null
  return (
    <ObjectSection heading="When these were dated">
      <figure aria-label={`${totalCount.toLocaleString('en-US')} dated samples, from ${formatHistoricalYear(range.startYear)} to ${formatHistoricalYear(range.endYear)}`} className="grid gap-1.5">
        <div className="relative h-8 rounded-md bg-study-ink/5 inset-ring inset-ring-study-ink/10">
          {samples.map((sample, index) => (
            <span
              key={`${sample.labId ?? 'sample'}-${index}`}
              aria-hidden="true"
              data-quick-hover={`About ${formatHistoricalYear(sample.calendarYear)}${Number.isFinite(sample.ageError ?? NaN) ? ` ± ${Math.round(sample.ageError as number)} years` : ''}`}
              data-quick-hover-detail={[sample.site, sample.material, sample.labId].filter(Boolean).join(' · ') || undefined}
              data-quick-hover-image={materialArtUrl(sample.material) ?? undefined}
              style={{ left: `${((sample.calendarYear - range.startYear) / (range.endYear - range.startYear)) * 100}%` }}
              className="group absolute inset-y-0 w-2.5 -translate-x-1/2 cursor-default"
            >
              <span className="absolute inset-y-1.5 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-study-accent/70 group-hover:inset-y-0.5 group-hover:w-1 group-hover:bg-study-accent" />
            </span>
          ))}
        </div>
        <div className="flex items-baseline justify-between text-style-meta tabular-nums text-study-text">
          <span>{formatHistoricalYear(range.startYear)}</span>
          <span>{totalCount.toLocaleString('en-US')} {totalCount === 1 ? 'sample' : 'samples'}</span>
          <span>{formatHistoricalYear(range.endYear)}</span>
        </div>
      </figure>
    </ObjectSection>
  )
}

// Where a group of finds was dug: each site by name, with the kind of place it was when its
// name says so (a tell, a midden, a burial mound) and that kind's drawing, which opens large.
// The records give no site type, so a site whose name says nothing is listed by name alone.
function FindSites({ detail }: { detail: WorldFeatureDetail }) {
  if (detail.kind !== 'activity') return null
  const sites = detail.sites ?? []
  if (sites.length === 0) return null
  const shown = sites.slice(0, 8)
  const kinds = shown.map((site) => siteKind(site))
  const countries = detail.countries ?? []
  return (
    <ObjectSection heading={sites.length === 1 ? 'Where it was found' : 'Where they were found'}>
      <ul role="list" className="grid gap-2">
        {shown.map((site, index) => {
          const kind = kinds[index]
          return (
            <li key={site} className="flex min-w-0 items-center gap-3">
              {kind?.art ? <DrawingThumbnail image={kind.art} caption={kind.art.caption} /> : null}
              <div className="grid min-w-0">
                <span className="text-style-body font-medium text-pretty text-study-ink">{site}</span>
                {kind ? <span className="text-style-meta text-study-text">{kind.label}</span> : null}
              </div>
            </li>
          )
        })}
      </ul>
      <p className="text-style-meta text-pretty text-study-muted">
        {[
          sites.length > shown.length ? `And ${(sites.length - shown.length).toLocaleString('en-US')} more ${sites.length - shown.length === 1 ? 'site' : 'sites'}.` : null,
          countries.length > 0 ? `In ${countries.slice(0, 3).join(' and ')}.` : null,
          kinds.some(Boolean) ? 'The kind of place comes from the site’s name; the records give no site type.' : null,
        ].filter(Boolean).join(' ')}
      </p>
    </ObjectSection>
  )
}

// One row per dated sample (mockup 30): lab id, site and material, the calendar date as
// "about 551 BCE", and the ± years; the raw radiocarbon age rides the row's tooltip and is
// spoken to screen readers.
function ActivityTraces({ detail }: { detail: WorldFeatureDetail }) {
  const traces = detail.kind === 'activity' ? detail.traces : undefined
  if (!traces?.length) return null
  const totalCount = detail.count ?? traces.length
  const remaining = totalCount - traces.length
  return (
    <DetailGroup heading={`Dated samples (${totalCount.toLocaleString('en-US')})`}>
      <CappedList
        items={traces}
        itemsLabel="dated samples"
        className="gap-0"
        renderItem={(trace, index) => {
          const aboutYear = Number.isFinite(trace.calendarYear ?? NaN)
            ? `about ${formatHistoricalYear(trace.calendarYear as number)}`
            : trace.calendarLabel
              ? `about ${trace.calendarLabel}`
              : formatTraceAge(trace)
          const plusMinus = Number.isFinite(trace.ageError ?? NaN) ? `± ${Math.round(trace.ageError as number)} years` : null
          const radiocarbonAge = formatTraceAge(trace)
          return (
            <div
              key={`${trace.labId ?? 'trace'}-${index}`}
              title={radiocarbonAge ?? undefined}
              className="grid grid-cols-[minmax(4.5rem,auto)_minmax(0,1fr)] items-baseline gap-x-3 gap-y-0.5 border-b panel-divider py-1.5 text-style-body last:border-b-0"
            >
              <span className="font-mono text-style-meta text-study-muted">{trace.labId ?? '—'}</span>
              <span className="min-w-0 truncate text-study-text">{[trace.site, trace.material].filter(Boolean).join(' · ') || trace.period || 'Dated sample'}</span>
              <span className="text-study-text tabular-nums">{aboutYear ?? 'No date'}</span>
              <span className="text-style-meta tabular-nums">{plusMinus ?? ''}</span>
              {radiocarbonAge ? <span className="sr-only">radiocarbon age {radiocarbonAge}</span> : null}
            </div>
          )
        }}
      />
      {remaining > 0 ? (
        <p className="text-style-meta text-pretty">
          {remaining.toLocaleString('en-US')} more dated {remaining === 1 ? 'sample' : 'samples'} in this group are not listed here.
        </p>
      ) : null}
    </DetailGroup>
  )
}

// "Where this comes from" (mockup 30): the cleaned citations and the collections they arrived
// through.
function ActivitySources({ detail }: { detail: WorldFeatureDetail }) {
  if (detail.kind !== 'activity') return null
  const references = detail.references ?? []
  const datasets = detail.datasetSources ?? []
  if (references.length + datasets.length === 0) return null
  return (
    <DetailGroup heading="Where this comes from">
      {references.length > 0 ? (
        <CappedList
          items={references}
          itemsLabel="citations"
          className="gap-1"
          renderItem={(reference) => <p key={reference} className="text-style-body text-pretty text-study-text">{reference}</p>}
        />
      ) : null}
      {datasets.length > 0 ? <p className="text-style-meta text-pretty">Collections: {datasets.join(', ')}</p> : null}
    </DetailGroup>
  )
}

// Credits & use: every source the record draws on with its licence, and for a city the exact
// identifiers and source records behind each of its names, counts, and capital years.
function CreditsSection({ credits, identifiers = [], sourceRecords = [] }: {
  credits: readonly WorldSourceCredit[]
  identifiers?: readonly string[]
  sourceRecords?: readonly string[]
}) {
  return (
    <DetailGroup heading="Credits & use">
      {credits.length > 0 ? (
        <ul className="grid gap-3">
          {credits.map((credit) => (
            <li key={credit.id} className="grid gap-0.5 text-style-body">
              <p className="text-pretty text-study-text">{credit.attribution}</p>
              <p className="text-style-meta">
                {credit.licenseUrl ? (
                  <SourcePreviewLink
                    href={credit.licenseUrl}
                    title={credit.license}
                    description={credit.attribution}
                    className={linkClasses}
                  >
                    {credit.license}
                  </SourcePreviewLink>
                ) : credit.license}
                {credit.version ? ` (${credit.version})` : ''}
                {credit.retrievedAt ? ` · Retrieved ${credit.retrievedAt.slice(0, 10)}` : ''}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      {identifiers.length > 0 ? <CreditRecordList heading="Identifiers" items={identifiers} /> : null}
      {sourceRecords.length > 0 ? <CreditRecordList heading="Source records" items={sourceRecords} /> : null}
    </DetailGroup>
  )
}

function CreditRecordList({ heading, items }: { heading: string; items: readonly string[] }): ReactNode {
  return (
    <section className="grid gap-1.5">
      <h5 className="text-style-meta font-medium text-study-ink">{heading}</h5>
      <ul className="grid gap-1 text-style-meta">
        {items.map((item) => <li key={item} className="break-words">{item}</li>)}
      </ul>
    </section>
  )
}
