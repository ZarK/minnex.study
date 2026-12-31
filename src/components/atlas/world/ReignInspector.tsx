import {
  ArrowTopRightOnSquareIcon,
  BookOpenIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  GlobeAltIcon,
  MapPinIcon,
} from '@heroicons/react/16/solid'
import { useMemo } from 'react'

import type { ReignCapital, ReignContext, ReignNearestSnapshot, ReignNeighbor, ReignRealmSnapshot } from '../../../domain/lineage'
import { SourcePreviewLink } from '../../knowledge/SourcePreviewLink'
import { HouseMark } from '../../lineage/HouseMark'
import { useShell } from '../../layout/shell-context'
import { mergeClassNames } from '../../merge-class-names'
import {
  ObjectCard,
  ObjectCardHead,
  ObjectMetaLine,
  ObjectSection,
  ObjectSections,
  ObjectSubheading,
  ObjectTitle,
} from '../../objects/ObjectCard'
import { Button, Chip } from '../../primitives'
import {
  filterSnapshotsForBounds,
  formatCompactReignSpan,
  formatLifeSpan,
  formatReignSnapshotSummary,
  houseColorIndex,
  resolveReignBounds,
  selectReignSnapshotForYear,
} from './ReignLensBar'
import { formatHistoricalYear } from './year-format'

export interface ReignInspectorOriginRealm {
  featureId: string
  name: string
  startYear: number | null
  endYear: number | null
}

export interface ReignInspectorProperties {
  reign: ReignContext
  currentYear: number
  compareStart: boolean
  compareStartYear: number | null
  onToggleCompareStart: () => void
  onJumpToSnapshot: (snapshot: ReignRealmSnapshot) => void
  onJumpToNearestBorders?: (nearest: ReignNearestSnapshot) => void
  onFocusLocation: (location: { label: string; subtitle?: string; longitude: number; latitude: number }) => void
  onStepReign: (neighbor: ReignNeighbor) => void
  originRealm?: ReignInspectorOriginRealm | null
  onSwitchReignOffice?: (officeId: string) => void
  onInspectFeature?: (featureId: string, name: string) => void
  activeBookEntityId: string | null
  workTitles?: ReadonlyMap<string, string>
  onToggleBookOnMap: (entityId: string) => void
  onInspectRealm?: () => void
}

function formatAreaLabel(areaSqKm: number | null): string | null {
  if (typeof areaSqKm !== 'number' || !Number.isFinite(areaSqKm) || areaSqKm <= 0) return null
  return `${Math.round(areaSqKm).toLocaleString('en-US')} km²`
}

// Docked right-hand Reign Inspector shown when the user clicks Details in Reign Mode.
export function ReignInspector({
  activeBookEntityId,
  compareStart,
  compareStartYear,
  currentYear,
  onFocusLocation,
  onInspectFeature,
  onInspectRealm,
  onJumpToNearestBorders,
  onJumpToSnapshot,
  onStepReign,
  onSwitchReignOffice,
  onToggleBookOnMap,
  onToggleCompareStart,
  originRealm = null,
  reign,
  workTitles,
}: ReignInspectorProperties) {
  const shell = useShell()
  const bounds = useMemo(() => resolveReignBounds(reign), [reign])
  const orderedSnapshots = useMemo(
    () => filterSnapshotsForBounds(reign.realm?.snapshots ?? [], bounds),
    [reign.realm?.snapshots, bounds],
  )
  const activeSnapshot = useMemo(
    () => selectReignSnapshotForYear(orderedSnapshots, currentYear),
    [orderedSnapshots, currentYear],
  )
  const nearestSnapshot = orderedSnapshots.length === 0 ? (reign.realm?.nearestSnapshot ?? null) : null
  const nearestMappedRuler = orderedSnapshots.length === 0 ? (reign.realm?.nearestMappedRuler ?? null) : null
  const snapshotSummary = useMemo(
    () => formatReignSnapshotSummary(orderedSnapshots, bounds, nearestSnapshot),
    [orderedSnapshots, bounds, nearestSnapshot],
  )

  const houseLabel = reign.person.primaryHouse ?? reign.person.houses[0]?.label ?? null
  const houseIndex = houseLabel ? houseColorIndex(houseLabel) : null
  const life = formatLifeSpan(reign.person.born, reign.person.died)
  const reignSpan = formatCompactReignSpan(reign.reign.start, reign.reign.end)
  const wikiUrl = reign.person.enwiki
    ? `https://en.wikipedia.org/wiki/${encodeURIComponent(reign.person.enwiki.replace(/ /g, '_'))}`
    : null

  const stitchedTitles = reign.reign.titles.length > 0
    ? reign.reign.titles.map((entry) => {
        const span = formatCompactReignSpan(entry.start, entry.end)
        return span ? `${entry.label} (${span})` : entry.label
      })
    : [reignSpan ? `${reign.office.label} (${reignSpan})` : reign.office.label]

  const birthplace = reign.person.birthplace ?? null
  const deathplace = reign.person.deathplace ?? null
  const activeRealmName = activeSnapshot?.name || reign.realm?.name || null
  const otherRealms = reign.otherRealms ?? []
  const precededBy = reign.office.precededBy ?? []
  const continuedBy = reign.office.continuedBy ?? []
  const canCompare = orderedSnapshots.length >= 2 && compareStartYear !== null

  const openLineageView = (lineageView?: 'descent' | 'family') => {
    shell.openRoute({
      view: 'lineage',
      lineageOffice: reign.office.id,
      ...(lineageView ? { lineageView } : {}),
      lineagePerson: reign.person.id,
    })
  }

  const focusCapital = (capital: ReignCapital) => {
    onFocusLocation({
      label: capital.name,
      subtitle: reign.realm?.name ? `Capital · ${reign.realm.name}` : 'Capital',
      longitude: capital.longitude,
      latitude: capital.latitude,
    })
  }

  return (
    <div data-reign-inspector="true" className="min-w-0">
      <ObjectCard variant="compact" label={`Reign of ${reign.person.label}`}>
      {/* 1. Ruler Header */}
      <ObjectCardHead>
        <ObjectTitle name={reign.person.label}>
          <ObjectMetaLine
            parts={[life].filter((part): part is string => Boolean(part))}
            badges={houseLabel && houseIndex !== null ? (
              <Chip>
                <HouseMark index={houseIndex} className="size-2.5 shrink-0" />
                <span>{houseLabel}</span>
              </Chip>
            ) : undefined}
          />
        </ObjectTitle>

        <p className="text-style-body text-pretty text-study-text">
          {stitchedTitles.join(' · ')}
        </p>

        {birthplace || deathplace ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-style-meta text-study-muted">
            {birthplace ? (
              birthplace.point ? (
                <button
                  type="button"
                  onClick={() => onFocusLocation({
                    label: birthplace.label,
                    subtitle: reign.person.born ? `Born ${formatHistoricalYear(reign.person.born.year)}` : 'Birthplace',
                    longitude: birthplace.point![0],
                    latitude: birthplace.point![1],
                  })}
                  className="inline-flex items-center gap-1 rounded-sm text-left text-study-text underline decoration-study-ink/25 underline-offset-2 hover:text-study-accent-text hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-study-accent"
                >
                  <span aria-hidden="true">★</span>
                  <span>Born in {birthplace.label}</span>
                </button>
              ) : (
                <span>Born in {birthplace.label}</span>
              )
            ) : null}
            {birthplace && deathplace ? <span aria-hidden="true" className="text-study-faint">·</span> : null}
            {deathplace ? (
              deathplace.point ? (
                <button
                  type="button"
                  onClick={() => onFocusLocation({
                    label: deathplace.label,
                    subtitle: reign.person.died ? `Died ${formatHistoricalYear(reign.person.died.year)}` : 'Deathplace',
                    longitude: deathplace.point![0],
                    latitude: deathplace.point![1],
                  })}
                  className="inline-flex items-center gap-1 rounded-sm text-left text-study-text underline decoration-study-ink/25 underline-offset-2 hover:text-study-accent-text hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-study-accent"
                >
                  <span aria-hidden="true">†</span>
                  <span>Died in {deathplace.label}</span>
                </button>
              ) : (
                <span>Died in {deathplace.label}</span>
              )
            ) : null}
          </div>
        ) : null}

        {wikiUrl ? (
          <div>
            <SourcePreviewLink
              href={wikiUrl}
              title={reign.person.label}
              className="inline-flex items-center gap-1 rounded-sm text-style-meta text-study-accent-text underline decoration-study-accent/40 underline-offset-2 hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
            >
              Wikipedia
              <ArrowTopRightOnSquareIcon aria-hidden="true" className="size-3 fill-current" />
            </SourcePreviewLink>
          </div>
        ) : null}
      </ObjectCardHead>

      <ObjectSections>
        {/* 2. Territory in this Reign */}
        <ObjectSection heading="Territory in this reign">
          {reign.realm ? (
            <div className="grid gap-3">
              <div className="grid gap-1">
                <p className="text-style-body font-medium text-study-ink">
                  {reign.realm.name}
                  {activeSnapshot && activeSnapshot.name && activeSnapshot.name !== reign.realm.name ? (
                    <span className="font-normal text-study-muted"> · {activeSnapshot.name}</span>
                  ) : null}
                </p>
                <p className="text-style-meta text-pretty tabular-nums text-study-muted">
                  {snapshotSummary.inspectorSummary}
                </p>
              </div>

              {canCompare ? (
                <div>
                  <Button
                    size="compact"
                    tone={compareStart ? 'primary' : 'secondary'}
                    aria-pressed={compareStart}
                    onClick={onToggleCompareStart}
                  >
                    <span aria-hidden="true" className="inline-block w-3.5 border-t-2 border-dashed border-current" />
                    {compareStart
                      ? `Comparing ${formatHistoricalYear(compareStartYear)} borders`
                      : `Compare ${formatHistoricalYear(compareStartYear)} borders`}
                  </Button>
                </div>
              ) : null}

              {orderedSnapshots.length === 0 && reign.mapReady && nearestSnapshot ? (
                <div data-reign-unmapped-guidance="true" className="grid gap-2 rounded-lg bg-study-surface/75 p-2.5 inset-ring inset-ring-study-ink/10">
                  <p className="text-style-meta text-pretty text-study-text">
                    No border map covers {reignSpan ?? formatHistoricalYear(currentYear)}.{' '}
                    {nearestSnapshot.direction === 'after' ? 'Earliest' : 'Latest'} mapped borders:{' '}
                    <span className="font-medium text-study-ink">{nearestSnapshot.name}</span>{' '}
                    ({formatHistoricalYear(nearestSnapshot.year)}).
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {onJumpToNearestBorders ? (
                      <Button
                        size="compact"
                        tone="primary"
                        data-reign-jump-nearest-borders="true"
                        onClick={() => onJumpToNearestBorders(nearestSnapshot)}
                      >
                        <GlobeAltIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
                        Jump to {formatHistoricalYear(nearestSnapshot.year)}
                      </Button>
                    ) : null}
                    {nearestMappedRuler && nearestMappedRuler.id !== reign.person.id ? (
                      <Button
                        size="compact"
                        tone="secondary"
                        data-reign-jump-nearest-ruler="true"
                        onClick={() => onStepReign(nearestMappedRuler)}
                      >
                        {nearestSnapshot.direction === 'after' ? 'Next mapped ruler' : 'Previous mapped ruler'}: {nearestMappedRuler.label}
                        {formatCompactReignSpan(nearestMappedRuler.start, nearestMappedRuler.end)
                          ? ` (${formatCompactReignSpan(nearestMappedRuler.start, nearestMappedRuler.end)})`
                          : ''}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {orderedSnapshots.length > 0 ? (
                <div className="grid gap-1.5">
                  <ObjectSubheading>Border snapshots</ObjectSubheading>
                  <div className="flex flex-wrap gap-1.5">
                    {orderedSnapshots.map((snapshot) => {
                      const active = activeSnapshot?.id === snapshot.id
                      const clampedStart = bounds ? Math.max(bounds.startYear, snapshot.startYear) : snapshot.startYear
                      const clampedEnd = bounds ? Math.min(bounds.endYear, snapshot.endYear) : snapshot.endYear
                      const spanLabel = formatCompactReignSpan({ year: clampedStart }, { year: Math.max(clampedStart, clampedEnd) })
                        ?? formatHistoricalYear(snapshot.startYear)
                      const area = formatAreaLabel(snapshot.areaSqKm)
                      const showPolityName = snapshot.name && snapshot.name !== reign.realm?.name
                      return (
                        <button
                          key={snapshot.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onJumpToSnapshot(snapshot)}
                          className={mergeClassNames(
                            'inline-flex min-h-7 flex-col items-start rounded-lg px-2.5 py-1 text-left transition-colors focus-visible:outline-2 focus-visible:outline-study-accent',
                            active
                              ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/35'
                              : 'bg-study-surface text-study-text inset-ring inset-ring-study-ink/12 hover:bg-study-ink/6 hover:text-study-ink',
                          )}
                        >
                          <span className="text-style-meta font-medium tabular-nums">{spanLabel}</span>
                          {showPolityName || area ? (
                            <span className="text-[11px] leading-tight tabular-nums text-study-muted">
                              {[showPolityName ? snapshot.name : null, area].filter(Boolean).join(' · ')}
                            </span>
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : null}

              {reign.realm.capitals.length > 0 ? (
                <div className="grid gap-1.5">
                  <ObjectSubheading>{reign.realm.capitals.length === 1 ? 'Capital' : 'Capitals'}</ObjectSubheading>
                  <div className="flex flex-wrap gap-1.5">
                    {reign.realm.capitals.map((capital) => (
                      <button
                        key={capital.id}
                        type="button"
                        onClick={() => focusCapital(capital)}
                        className="inline-flex min-h-7 items-center gap-1 rounded-full bg-study-surface px-2.5 py-1 text-style-meta font-medium text-study-text inset-ring inset-ring-study-ink/12 transition-colors hover:bg-study-ink/6 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
                      >
                        <MapPinIcon aria-hidden="true" className="size-3.5 shrink-0 fill-study-accent" />
                        <span>{capital.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-style-body text-pretty text-study-muted">
              {reign.mapReady
                ? 'No mapped territory borders are recorded for this reign.'
                : 'Install World history map in Library to view realm borders for this reign.'}
            </p>
          )}

          {otherRealms.length > 0 || originRealm ? (
            <div data-reign-other-realms="true" className={mergeClassNames('grid gap-1.5', reign.realm && 'mt-3 border-t panel-divider pt-3')}>
              <ObjectSubheading>Also ruled during this reign</ObjectSubheading>
              <ul role="list" className="grid gap-1.5">
                {otherRealms.map((other) => {
                  const spanLabel = formatCompactReignSpan(other.start, other.end)
                  const activeInYear = (
                    (other.start === undefined || currentYear >= other.start.year)
                    && (other.end === undefined || currentYear <= other.end.year)
                    && selectReignSnapshotForYear(other.snapshots, currentYear) !== null
                  )
                  const metaLine = [other.officeLabel, spanLabel].filter(Boolean).join(' · ')
                  return (
                    <li key={`${other.officeId}:${other.name}`}>
                      <button
                        type="button"
                        data-reign-other-realm={other.officeId}
                        onClick={() => onSwitchReignOffice?.(other.officeId)}
                        disabled={!onSwitchReignOffice}
                        title={`Switch succession bar to ${other.officeLabel}`}
                        className={mergeClassNames(
                          'flex w-full min-h-10 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-study-accent',
                          activeInYear
                            ? 'bg-study-accent-soft/45 text-study-ink inset-ring inset-ring-study-accent/25 hover:bg-study-accent-soft/75'
                            : 'bg-study-surface text-study-text inset-ring inset-ring-study-ink/12 hover:bg-study-ink/6',
                        )}
                      >
                        <span className="grid min-w-0">
                          <span className="truncate text-style-body font-medium text-study-ink">{other.name}</span>
                          {metaLine ? (
                            <span className="truncate text-style-meta tabular-nums text-study-muted">{metaLine}</span>
                          ) : null}
                        </span>
                        <span className="shrink-0 text-style-meta font-medium text-study-accent-text">
                          {activeInYear ? 'Active' : 'Switch'}
                        </span>
                      </button>
                    </li>
                  )
                })}
                {originRealm ? (
                  <li key={`origin:${originRealm.featureId}`}>
                    <button
                      type="button"
                      data-reign-origin-realm={originRealm.featureId}
                      onClick={() => onInspectFeature?.(originRealm.featureId, originRealm.name)}
                      disabled={!onInspectFeature}
                      title={`Inspect ${originRealm.name}`}
                      className="flex w-full min-h-10 items-center justify-between gap-2 rounded-lg bg-study-accent-soft/45 px-2.5 py-1.5 text-left text-study-ink inset-ring inset-ring-study-accent/25 transition-colors hover:bg-study-accent-soft/75 focus-visible:outline-2 focus-visible:outline-study-accent"
                    >
                      <span className="grid min-w-0">
                        <span className="truncate text-style-body font-medium text-study-ink">{originRealm.name}</span>
                        <span className="truncate text-style-meta tabular-nums text-study-muted">
                          {[
                            'Selected realm',
                            originRealm.startYear !== null || originRealm.endYear !== null
                              ? formatCompactReignSpan(
                                  originRealm.startYear !== null ? { year: originRealm.startYear } : undefined,
                                  originRealm.endYear !== null ? { year: originRealm.endYear } : undefined,
                                )
                              : null,
                          ].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <span className="shrink-0 text-style-meta font-medium text-study-accent-text">Active</span>
                    </button>
                  </li>
                ) : null}
              </ul>
            </div>
          ) : null}
        </ObjectSection>

        {/* 3. Succession Strip */}
        <ObjectSection heading="Succession">
          <div className="grid gap-3">
            {reign.before || reign.after ? (
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {reign.before ? (
                  <button
                    type="button"
                    onClick={() => onStepReign(reign.before!)}
                    className="flex min-h-11 min-w-0 items-center gap-1.5 rounded-lg bg-study-surface px-2.5 py-1.5 text-left inset-ring inset-ring-study-ink/12 transition-colors hover:bg-study-ink/6 focus-visible:outline-2 focus-visible:outline-study-accent"
                  >
                    <ChevronLeftIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
                    <span className="grid min-w-0">
                      <span className="truncate text-style-body font-medium text-study-ink">{reign.before.label}</span>
                      {formatCompactReignSpan(reign.before.start, reign.before.end) ? (
                        <span className="truncate text-style-meta tabular-nums text-study-muted">
                          {formatCompactReignSpan(reign.before.start, reign.before.end)}
                        </span>
                      ) : null}
                    </span>
                  </button>
                ) : null}
                {reign.after ? (
                  <button
                    type="button"
                    onClick={() => onStepReign(reign.after!)}
                    className="flex min-h-11 min-w-0 items-center justify-between gap-1.5 rounded-lg bg-study-surface px-2.5 py-1.5 text-left inset-ring inset-ring-study-ink/12 transition-colors hover:bg-study-ink/6 focus-visible:outline-2 focus-visible:outline-study-accent"
                  >
                    <span className="grid min-w-0">
                      <span className="truncate text-style-body font-medium text-study-ink">{reign.after.label}</span>
                      {formatCompactReignSpan(reign.after.start, reign.after.end) ? (
                        <span className="truncate text-style-meta tabular-nums text-study-muted">
                          {formatCompactReignSpan(reign.after.start, reign.after.end)}
                        </span>
                      ) : null}
                    </span>
                    <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
                  </button>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-wrap gap-1.5">
              <Button size="compact" tone="secondary" data-reign-open-lineage="true" onClick={() => openLineageView()}>
                Lineage
              </Button>
              <Button size="compact" tone="secondary" onClick={() => openLineageView('descent')}>
                Descent
              </Button>
              <Button size="compact" tone="secondary" onClick={() => openLineageView('family')}>
                Family
              </Button>
            </div>

            {precededBy.length > 0 || continuedBy.length > 0 ? (
              <div className="grid gap-1.5 border-t panel-divider pt-2.5 text-style-meta text-study-muted">
                {precededBy.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>Preceded by</span>
                    {precededBy.map((link) => (
                      <button
                        key={link.officeId}
                        type="button"
                        onClick={() => shell.openRoute({ view: 'lineage', lineageOffice: link.officeId })}
                        className="rounded-sm text-study-accent-text underline decoration-study-accent/35 underline-offset-2 hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-study-accent"
                      >
                        ← {link.label}
                      </button>
                    ))}
                  </div>
                ) : null}
                {continuedBy.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>Continued by</span>
                    {continuedBy.map((link) => (
                      <button
                        key={link.officeId}
                        type="button"
                        onClick={() => shell.openRoute({ view: 'lineage', lineageOffice: link.officeId })}
                        className="rounded-sm text-study-accent-text underline decoration-study-accent/35 underline-offset-2 hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-study-accent"
                      >
                        {link.label} →
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </ObjectSection>

        {/* 4. In Your Books */}
        {reign.books.length > 0 ? (
          <ObjectSection heading="In your books" count={reign.books.length}>
            <ul role="list" className="grid gap-2.5">
              {reign.books.map((book) => {
                const title = workTitles?.get(book.workId) ?? book.workId
                const shownOnMap = activeBookEntityId === book.id
                const passages = typeof book.passages === 'number' && book.passages > 0
                  ? `${book.passages.toLocaleString('en-US')} ${book.passages === 1 ? 'passage' : 'passages'}`
                  : null
                return (
                  <li key={book.id} className="grid gap-2 rounded-lg bg-study-surface/75 p-2.5 inset-ring inset-ring-study-ink/10">
                    <div className="grid gap-0.5">
                      <p className="text-style-body font-medium text-pretty text-study-ink">{title}</p>
                      <p className="text-style-meta text-study-muted">
                        {[book.label, passages].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="compact"
                        tone={shownOnMap ? 'primary' : 'secondary'}
                        aria-pressed={shownOnMap}
                        onClick={() => onToggleBookOnMap(book.id)}
                      >
                        <GlobeAltIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
                        {shownOnMap ? 'Hide on map' : 'Show on map'}
                      </Button>
                      <Button
                        size="compact"
                        tone="ghost"
                        onClick={() => shell.readSource({ kind: 'entity', entityId: book.id })}
                      >
                        <BookOpenIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
                        Read passages
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          </ObjectSection>
        ) : null}

        {/* 5. Quiet About <Realm> switch (only when a drawn realm polygon exists to inspect) */}
        {activeRealmName && onInspectRealm && (orderedSnapshots.length > 0 || Boolean(reign.realm?.initialTarget)) ? (
          <ObjectSection heading="Realm record">
            <Button size="compact" tone="secondary" onClick={onInspectRealm}>
              <GlobeAltIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
              About {activeRealmName}
            </Button>
          </ObjectSection>
        ) : null}
      </ObjectSections>
      </ObjectCard>
    </div>
  )
}
