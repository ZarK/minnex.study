import { BookOpenIcon, ClockIcon, MapPinIcon } from '@heroicons/react/16/solid'
import { useEffect, useMemo, useState } from 'react'

import { matchesAnchorFilter, type AnchorFilterValue, type ReferenceAnchor } from '../../domain/anchors'
import { fetchAtlasPlace } from '../../resources/atlas-api'
import { placeSelectionFor } from '../../screens/atlas-map-context'
import { displayPlaceName } from '../atlas/place-display'
import { useShell } from '../layout/shell-context'
import { CappedList, Disclosure } from '../primitives'
import { AnchorBadges } from '../study/AnchorBadges'
import { AnchorFilter, type AnchorFilterOption } from '../study/AnchorFilter'
import { groupPassagesByBook, initiallyOpenBooks, type PassageRow } from './object-card-model'

// The most passages listed at once. A widely named person (David, Jesus) appears in thousands;
// past this the list says so, and Read passages still steps through every one.
export const APPEARS_IN_CAP = 200
const TOP_PLACES_LIMIT = 8

export interface EntityTopPlace {
  id: string
  name: string
  count: number
  kind: 'place-id' | 'entity-id'
}

// Ranks the most frequently referenced Atlas place ids across a set of passage rows.
export function rankAnchorPlaceIds(
  anchors: ReadonlyMap<string, ReferenceAnchor>,
  addresses: readonly string[],
  limit = TOP_PLACES_LIMIT,
): { placeId: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const address of addresses) {
    const placeIds = anchors.get(address)?.placeIds
    if (!placeIds || placeIds.length === 0) continue
    const uniqueInRow = new Set(placeIds)
    for (const placeId of uniqueInRow) {
      counts.set(placeId, (counts.get(placeId) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([placeId, count]) => ({ placeId, count }))
    .sort((left, right) => right.count - left.count || left.placeId.localeCompare(right.placeId))
    .slice(0, limit)
}

export interface EntityAppearancesProperties {
  // Per-row anchors for the first APPEARS_IN_CAP rows (useReferenceAnchors), shared with the
  // card so its Show on map knows when nothing is on the map.
  anchors: ReadonlyMap<string, ReferenceAnchor>
  anchorsLoading: boolean
  corpusId: string
  entityId: string
  id?: string
  // Every passage in reading order (orderPassages).
  rows: readonly PassageRow[]
  total: number
  // Optional pre-ranked top places linked with this person/group, shown as 1-click Atlas chips
  // above the chapter disclosures.
  topPlaces?: readonly EntityTopPlace[]
}

// "Appears in": every passage that names this person or place, grouped by book in reading
// order, each row opening Reading at that passage with ‹ › stepping through the rest.
export function EntityAppearances({ anchors, anchorsLoading, corpusId, entityId, id, rows, topPlaces, total }: EntityAppearancesProperties) {
  const { openObject, openRoute, showOnMap } = useShell()
  const [filter, setFilter] = useState<AnchorFilterValue>('all')
  const visible = useMemo(() => rows.slice(0, APPEARS_IN_CAP), [rows])
  const openBooks = useMemo(() => initiallyOpenBooks(groupPassagesByBook(visible)), [visible])

  // Fallback: when the caller did not supply pre-ranked place entities, resolve the most
  // frequent Atlas place ids directly from the row anchors so the Top places strip still shows.
  const anchorPlaceRanks = useMemo(
    () => (topPlaces && topPlaces.length > 0 ? [] : rankAnchorPlaceIds(anchors, visible.map((row) => row.address))),
    [anchors, topPlaces, visible],
  )
  const anchorPlaceKey = anchorPlaceRanks.map((entry) => `${entry.placeId}:${entry.count}`).join('|')
  const [resolvedAnchorPlaces, setResolvedAnchorPlaces] = useState<readonly EntityTopPlace[]>([])
  useEffect(() => {
    if (anchorPlaceRanks.length === 0) {
      setResolvedAnchorPlaces([])
      return
    }
    const controller = new AbortController()
    void Promise.all(anchorPlaceRanks.map(async ({ placeId, count }): Promise<EntityTopPlace | null> => {
      try {
        const place = await fetchAtlasPlace(placeId, { signal: controller.signal })
        if (!place) return null
        return { id: place.id, name: displayPlaceName(place.label), count, kind: 'place-id' }
      } catch {
        return null
      }
    })).then((results) => {
      if (!controller.signal.aborted) {
        setResolvedAnchorPlaces(results.filter((entry): entry is EntityTopPlace => entry !== null))
      }
    })
    return () => controller.abort()
    // anchorPlaceKey captures every input in anchorPlaceRanks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorPlaceKey])

  const shownTopPlaces = (topPlaces && topPlaces.length > 0 ? topPlaces : resolvedAnchorPlaces).slice(0, TOP_PLACES_LIMIT)

  const jumpToTopPlace = (place: EntityTopPlace) => {
    if (place.kind === 'place-id') {
      openRoute({ view: 'atlas', selection: placeSelectionFor(place.id) })
      return
    }
    showOnMap({ kind: 'entity', entityId: place.id })
  }

  // "With a date" is offered only when some passage really has one.
  const hasDates = visible.some((row) => anchors.get(row.address)?.event !== undefined)
  // Counts are said only once every listed passage has been checked, so a batch still on its
  // way never reads as "0 on the map".
  const settled = !anchorsLoading && visible.length > 0 && visible.every((row) => anchors.has(row.address))
  const mappedCount = visible.filter((row) => (anchors.get(row.address)?.placeCount ?? 0) > 0).length
  const datedCount = visible.filter((row) => anchors.get(row.address)?.event !== undefined).length
  const activeFilter: AnchorFilterValue = filter === 'with-date' && !hasDates ? 'all' : filter
  const shown = visible.filter((row) => matchesAnchorFilter(anchors.get(row.address), activeFilter))
  const groups = groupPassagesByBook(shown)
  const options: AnchorFilterOption[] = [
    { value: 'all', label: 'All' },
    { value: 'on-map', label: 'On the map', icon: MapPinIcon },
    ...(hasDates ? [{ value: 'with-date' as const, label: 'With a date', icon: ClockIcon }] : []),
  ]

  const openPassage = (row: PassageRow) => openObject(
    { kind: 'passage', corpusId, start: row.address, end: row.address },
    { source: { kind: 'entity', entityId }, item: row.item },
  )

  return (
    <section id={id} tabIndex={id ? -1 : undefined} aria-labelledby={id ? `${id}-heading` : undefined} className="min-w-0 scroll-mt-4 focus:outline-none">
      <div className="grid min-w-0 gap-3 px-4 pt-4 pb-2">
        <h3 id={id ? `${id}-heading` : undefined} className="text-style-section text-study-ink">
          Appears in <span className="text-study-muted tabular-nums">({total.toLocaleString('en-US')})</span>
        </h3>
        <AnchorFilter
          size="sm"
          className="justify-self-start"
          label="Show passages"
          options={options}
          value={activeFilter}
          onChange={setFilter}
        />
        {settled ? (
          <p className="text-style-meta tabular-nums">
            {mappedCount.toLocaleString('en-US')} of {total > visible.length ? `the first ${visible.length.toLocaleString('en-US')}` : visible.length.toLocaleString('en-US')} on the map
            {hasDates ? ` · ${datedCount.toLocaleString('en-US')} with a date` : ''}
          </p>
        ) : null}
        {shownTopPlaces.length > 0 ? (
          <div role="region" aria-label="Top places" className="grid gap-1.5">
            <p className="text-style-meta">Top places</p>
            <ul role="list" className="flex flex-wrap gap-1.5">
              {shownTopPlaces.map((place) => (
                <li key={`${place.kind}:${place.id}`}>
                  <button
                    type="button"
                    aria-label={`Show ${place.name} on map (${place.count.toLocaleString('en-US')})`}
                    onClick={() => jumpToTopPlace(place)}
                    className="inline-flex min-h-7 items-center gap-1 rounded-full bg-study-surface px-2.5 py-0.5 text-style-meta text-study-text inset-ring inset-ring-study-ink/10 hover:bg-study-accent-soft hover:text-study-accent-text hover:inset-ring-study-accent/30 focus-visible:outline-2 focus-visible:outline-study-accent"
                  >
                    <MapPinIcon aria-hidden="true" className="size-3 shrink-0 fill-current opacity-70" />
                    <span className="max-w-36 truncate">{place.name}</span>
                    <span className="tabular-nums text-study-faint">{place.count.toLocaleString('en-US')}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      {groups.length === 0 ? (
        <p role={anchorsLoading ? 'status' : undefined} className="px-4 pb-4 text-style-body text-pretty text-study-faint">
          {anchorsLoading
            ? 'Still checking which passages are on the map…'
            : activeFilter === 'on-map'
              ? 'None of these passages are on the map.'
              : 'None of these passages have a date.'}
        </p>
      ) : (
        <div className="grid min-w-0">
          {groups.map((group) => (
            <Disclosure key={group.book} heading={group.book} count={group.rows.length} defaultOpen={openBooks.has(group.book)}>
              <CappedList
                items={group.rows}
                itemsLabel="passages"
                className="min-w-0 gap-1"
                renderItem={(row) => (
                  <button
                    key={row.address}
                    type="button"
                    onClick={() => openPassage(row)}
                    className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-style-body text-study-text hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent sm:min-h-8"
                  >
                    <BookOpenIcon aria-hidden="true" className="size-3.5 shrink-0 fill-study-faint" />
                    <span className="min-w-0 flex-1 truncate">{row.displayAddress}</span>
                    <AnchorBadges anchor={anchors.get(row.address)} className="min-w-0 shrink justify-end" />
                  </button>
                )}
              />
            </Disclosure>
          ))}
        </div>
      )}
      {total > visible.length ? (
        <p className="px-4 pb-4 text-style-meta text-pretty">
          Showing the first {visible.length.toLocaleString('en-US')} of {total.toLocaleString('en-US')}. Read passages steps through all of them.
        </p>
      ) : null}
    </section>
  )
}
