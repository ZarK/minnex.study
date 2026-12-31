import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'

import type { SettlementPackAvailability, WorldFeature, WorldLayerId, WorldScene } from '../../../domain/world-atlas'
import { mergeClassNames } from '../../merge-class-names'
import type { OhmFeature } from '../mvt'
import { ohmCategory, ohmFeatureDates, ohmFeatureName } from '../ohm-style'
import { listCountLabel } from './browse-counts'
import { MAP_ART_LABEL, REALM_COVERAGE_NOTE, WORLD_LAYER_LABELS, isWorldLayerVisible, mapArtNote, type MapArtPart } from './map-key'
import { MapMarkSymbol } from './MapMarkSymbol'
import { MAP_MARK_LABELS, PLACE_MARK_LABELS, mapMarkOfFeature, placeMarkOf, settlementMarkOf } from './settlement-marks'
import { formatHistoricalYear, formatHistoricalYearSpan } from './year-format'

// Worldwide totals for the shown year, from the counts request (null while unknown).
export interface WorldListTotals {
  realms: number | null
  settlements: number | null
  landmarks: number | null
  landUseRegions: number | null
  biomes: number | null
  periodLandUse: number | null
}

export interface WorldStructuredViewProperties {
  // Fired by a row's name: the atlas selects the thing, frames it on the map in its own time,
  // and returns to the map.
  onShowOnMap: (feature: WorldFeature) => void
  scene: WorldScene | null
  selectedFeatureId: string | null
  namedWaters?: readonly WorldFeature[]
  layerVisibility?: Readonly<Partial<Record<WorldLayerId, boolean>>>
  environmentInstalled?: boolean
  worldTotals?: WorldListTotals | null
  settlementPackAvailability?: SettlementPackAvailability | null
  // The engraved map art's parts the map draws (none while it is off or cannot be drawn).
  mapArtParts?: readonly MapArtPart[]
  // The live layer's features in view; null while that layer is off.
  liveFeatures?: readonly OhmFeature[] | null
  liveAttribution?: string | null
  // A condition the reader can act on (the scene could not update), shown above the groups.
  problem?: ReactNode
}

// Caps each group at a readable size; the count line states the cap honestly so a
// truncated table never reads as complete coverage.
const MAX_STRUCTURED_WORLD_ROWS = 150
const MAX_STRUCTURED_WATER_ROWS = 500
const MAX_LIVE_ROWS = 100

interface WorldColumn {
  header: string
  numeric?: boolean
  value: (feature: WorldFeature) => string
}

interface ListGroup {
  id: string
  heading: string
  countLabel: string
  content: ReactNode
}

// The atlas's List: the keyboard- and screen-reader-accessible equivalent of the map. Every
// layer the map draws becomes a group with its own heading, a count that explains itself
// ("11 here · 45 in 48 CE"), and a semantic <table> sharing the selection the map reads and
// writes, so nothing essential lives only in pixels. The name is each row's one action. A
// layer that is off, or a pack that is not on this device, has no group at all.
export function WorldStructuredView({
  onShowOnMap,
  scene,
  selectedFeatureId,
  namedWaters = [],
  layerVisibility = {},
  environmentInstalled = false,
  worldTotals = null,
  settlementPackAvailability = null,
  mapArtParts = [],
  liveFeatures = null,
  liveAttribution = null,
  problem = null,
}: WorldStructuredViewProperties) {
  const groupHeadings = useRef(new Map<string, HTMLHeadingElement | null>())
  const mapArtNoteText = mapArtNote(mapArtParts)
  const navigationId = useId()

  if (!scene) {
    return (
      <div className="grid gap-4">
        {problem}
        <p role="status" className="text-style-body text-pretty text-study-faint">The map has not loaded this year yet.</p>
      </div>
    )
  }

  const yearLabel = scene.year.label
  const visible = (layerId: WorldLayerId) => isWorldLayerVisible(layerId, layerVisibility)
  const shared = { onShowOnMap, selectedFeatureId }
  const territories = scene.layers.territories.features
  // The realm sources also map alliances and leagues (groups of realms); they get their own
  // group so they never read as realms.
  const isAlliance = (feature: WorldFeature) => String(feature.properties.kind) === 'alliance'
  const realms = territories.filter((feature) => !isAlliance(feature))
  const alliances = territories.filter(isAlliance)
  const groups: ListGroup[] = []

  if (visible('territories')) {
    groups.push({
      id: 'realms',
      heading: 'Realms',
      countLabel: listCountLabel(realms.length, worldTotals?.realms, yearLabel),
      content: (
        <WorldLayerTable
          {...shared}
          caption={`Every realm and country drawn for ${yearLabel}, with when it existed. Choosing one shows it on the map in its own time.`}
          columns={[
            { header: 'When', value: (feature) => stringProperty(feature, 'spanLabel') ?? 'No date is available' },
          ]}
          emptyNote={`${REALM_COVERAGE_NOTE} The sources cover many regions and times unevenly. Try another year or move the map.`}
          features={realms}
          heading="Realms"
          nameHeader="Name"
        />
      ),
    })
  }
  // Cities through time not on this device (or not ready) has no group: the Layers popover
  // offers to add it instead.
  if (visible('settlements') && (settlementPackAvailability === 'installed' || settlementPackAvailability === null)) {
    groups.push({
      id: 'cities',
      heading: WORLD_LAYER_LABELS.settlements,
      countLabel: listCountLabel(scene.layers.settlements?.features.length ?? 0, worldTotals?.settlements, yearLabel),
      content: (
        <WorldLayerTable
          {...shared}
          caption={`Every city drawn for ${yearLabel}, capitals first and then by size. Its mark on the map, period and modern names, published population observations, rank, capital status, and sources stay available without relying on the map symbols.`}
          withMarks
          columns={[
            { header: 'On the map', value: (feature) => MAP_MARK_LABELS[settlementMarkOf(feature.properties)] },
            {
              header: 'Period name',
              value: (feature) => stringProperty(feature, 'periodName')
                ?? (booleanProperty(feature, 'periodNameAvailable') ? stringProperty(feature, 'name') : null)
                ?? 'No period name is recorded for this year.',
            },
            { header: 'Modern name', value: (feature) => stringProperty(feature, 'modernName') ?? stringProperty(feature, 'name') ?? '—' },
            { header: 'Population observation', numeric: true, value: settlementPopulationObservation },
            {
              header: 'Rank',
              numeric: true,
              value: (feature) => {
                const rank = numberProperty(feature, 'globalRank') ?? numberProperty(feature, 'rank')
                const basis = stringProperty(feature, 'rankBasis')
                  ?? [stringProperty(feature, 'populationSourceId'), stringProperty(feature, 'populationRelationship')].filter(Boolean).join(' · ')
                return [rank === null ? null : `#${rank.toLocaleString('en-US')}`, basis].filter(Boolean).join(' · ') || 'No published rank'
              },
            },
            {
              header: 'Capital',
              value: (feature) => {
                const capitalOf = stringListProperty(feature, 'capitalOf')
                return booleanProperty(feature, 'isCapital') || booleanProperty(feature, 'capital')
                  ? (capitalOf.length > 0 ? `Capital of ${capitalOf.join(', ')}` : 'Capital in this year')
                  : 'Not recorded as a capital in this year'
              },
            },
            {
              header: 'Sources',
              value: (feature) => settlementSourceSummary(feature, scene.credits),
            },
          ]}
          emptyNote="No cities are mapped here for this year. Published historical population and place sources cover regions unevenly; an empty view never means that nobody lived here. Try another year or move the map."
          features={scene.layers.settlements?.features ?? []}
          heading={WORLD_LAYER_LABELS.settlements}
          nameHeader="Map name"
        />
      ),
    })
  }
  if (visible('landmarks')) {
    groups.push({
      id: 'places',
      heading: WORLD_LAYER_LABELS.landmarks,
      countLabel: listCountLabel(scene.layers.landmarks.features.length, worldTotals?.landmarks, yearLabel),
      content: (
        <WorldLayerTable
          {...shared}
          caption={`Every place drawn for ${yearLabel}, with its mark on the map and the years it covers. Choosing one shows it on the map in its own time.`}
          withMarks
          columns={[
            { header: 'On the map', value: (feature) => PLACE_MARK_LABELS[placeMarkOf(feature.properties)] },
            {
              header: 'When',
              // An undated place states "No date recorded" (mockup 11's honest wording) —
              // present in the List even while its pin waits behind "Include undated places".
              value: (feature) => (numberProperty(feature, 'startYear') === null && numberProperty(feature, 'endYear') === null
                ? 'No date recorded'
                : formatHistoricalYearSpan(numberProperty(feature, 'startYear'), numberProperty(feature, 'endYear'))),
            },
          ]}
          emptyNote="No places here for this year. The sources describe some regions far more richly than others — an empty area means they are incomplete there, not that nothing happened here. Try another year or move the map."
          features={scene.layers.landmarks.features}
          heading={WORLD_LAYER_LABELS.landmarks}
          nameHeader="Name"
        />
      ),
    })
  }
  if (visible('activity')) {
    groups.push({
      id: 'finds',
      heading: WORLD_LAYER_LABELS.activity,
      // Groups of finds depend on the view, so a worldwide count of groups would be a number
      // the map could never show; the group states only what is here.
      countLabel: listCountLabel(scene.layers.activity.features.length, null, yearLabel),
      content: (
        <WorldLayerTable
          {...shared}
          caption={`Every group of dated finds drawn for ${yearLabel}, with how many finds it holds and the years they cover. Coverage is uneven, strongest in Europe. Choosing one shows it on the map.`}
          columns={[
            { header: 'Finds', numeric: true, value: (feature) => numberProperty(feature, 'count')?.toLocaleString('en-US') ?? '—' },
            { header: 'From–To', value: (feature) => formatHistoricalYearSpan(numberProperty(feature, 'startYear'), numberProperty(feature, 'endYear')) },
          ]}
          note="Coverage is uneven, strongest in Europe."
          features={scene.layers.activity.features}
          heading={WORLD_LAYER_LABELS.activity}
          nameHeader="Area"
        />
      ),
    })
  }
  if (visible('landuse')) {
    groups.push({
      id: 'farming',
      heading: WORLD_LAYER_LABELS.landuse,
      countLabel: listCountLabel(scene.layers.landUse.features.length, worldTotals?.landUseRegions, yearLabel),
      content: (
        <WorldLayerTable
          {...shared}
          caption={`Every farming and land use region drawn for ${yearLabel}, with its main way of living. Choosing one shows it on the map.`}
          columns={[
            { header: 'Way of living', value: (feature) => stringProperty(feature, 'dominantLabel') ?? '—' },
          ]}
          note={scene.landUsePeriod ? `Drawn from the map of ${scene.landUsePeriod.label}.` : undefined}
          features={scene.layers.landUse.features}
          heading={WORLD_LAYER_LABELS.landuse}
          nameHeader="Region"
        />
      ),
    })
  }
  if (environmentInstalled && visible('periodlanduse')) {
    const periodLabel = scene.periodLandUsePeriod?.label ?? null
    groups.push({
      id: 'cropland',
      heading: WORLD_LAYER_LABELS.periodlanduse,
      countLabel: listCountLabel(scene.layers.periodLandUse.features.length, worldTotals?.periodLandUse, yearLabel),
      content: (
        <WorldLayerTable
          {...shared}
          caption={`Cropland, grazing, and built-up land drawn for ${yearLabel} from the nearest published HYDE estimate${periodLabel ? `, ${periodLabel}` : ''}. Extents are half-degree areas. Choosing one shows it on the map.`}
          columns={[
            { header: 'Areas', numeric: true, value: (feature) => numberProperty(feature, 'cellCount')?.toLocaleString('en-US') ?? '—' },
          ]}
          note={periodLabel ? `Drawn from the estimate for ${periodLabel}.` : undefined}
          emptyNote="No cropland or grazing is mapped here for this year. Deep time can honestly hold none at all; try a year closer to a published estimate, or move the map."
          features={scene.layers.periodLandUse.features}
          heading={WORLD_LAYER_LABELS.periodlanduse}
          nameHeader="Use"
        />
      ),
    })
  }
  if (environmentInstalled && visible('biomes')) {
    const biomes = scene.layers.biomes.features.filter((feature) => feature.properties.kind === 'biome')
    groups.push({
      id: 'landscapes',
      heading: WORLD_LAYER_LABELS.biomes,
      countLabel: `${biomes.length.toLocaleString('en-US')} here`,
      content: (
        <WorldLayerTable
          {...shared}
          caption="Today's natural landscapes in view — each ecoregion named, with its biome and realm, as present-day character, never a reconstruction of past vegetation. Choosing one shows it on the map."
          columns={[
            { header: 'Biome', value: (feature) => stringProperty(feature, 'biome') ?? '—' },
            { header: 'Realm', value: (feature) => stringProperty(feature, 'realm') ?? '—' },
          ]}
          note="Today's landscapes, shown in every year."
          emptyNote="No natural landscape is drawn here. Move the map to land the sources describe."
          features={biomes}
          heading={WORLD_LAYER_LABELS.biomes}
          nameHeader="Landscape"
        />
      ),
    })
  }
  if (namedWaters.length > 0) {
    groups.push({
      id: 'waters',
      heading: 'Seas, lakes and rivers',
      countLabel: `${namedWaters.length.toLocaleString('en-US')} here`,
      content: (
        <WorldLayerTable
          {...shared}
          cap={MAX_STRUCTURED_WATER_ROWS}
          caption="Modern names of seas, lakes and rivers from Natural Earth, plus Oslofjord and Drøbak Sound from Wikidata. These names do not change with the year. Choosing one shows it on the map."
          columns={[
            { header: 'Kind', value: (feature) => stringProperty(feature, 'featureClass') ?? (feature.properties.kind === 'river-name' ? 'river' : 'water') },
          ]}
          note="Modern names, shown in every year."
          features={namedWaters}
          heading="Seas, lakes and rivers"
          nameHeader="Name"
        />
      ),
    })
  }
  if (visible('territories') && alliances.length > 0) {
    groups.push({
      id: 'alliances',
      heading: 'Alliances',
      countLabel: `${alliances.length.toLocaleString('en-US')} here`,
      content: (
        <WorldLayerTable
          {...shared}
          caption={`Alliances and leagues drawn for ${yearLabel}: groups of realms the sources map together. Choosing one shows it on the map.`}
          columns={[
            { header: 'When', value: (feature) => stringProperty(feature, 'spanLabel') ?? 'No date is available' },
          ]}
          features={alliances}
          heading="Alliances"
          nameHeader="Name"
        />
      ),
    })
  }
  if (liveFeatures) {
    groups.push({
      id: 'live',
      heading: 'Live historical detail',
      countLabel: `${liveFeatures.length.toLocaleString('en-US')} here`,
      content: <LiveDetailTable features={liveFeatures} attribution={liveAttribution} />,
    })
  }

  const jumpTo = (groupId: string) => {
    const heading = groupHeadings.current.get(groupId)
    heading?.scrollIntoView({ block: 'start' })
    heading?.focus({ preventScroll: true })
  }

  return (
    <div className="grid gap-8">
      {problem}
      {mapArtNoteText ? (
        <section aria-label="Map background" className="rounded-lg bg-study-ink/3 px-3 py-2 inset-ring inset-ring-study-ink/8">
          <h2 className="text-style-label text-study-ink">{MAP_ART_LABEL}</h2>
          <p className="mt-1 text-style-meta text-pretty text-study-muted">{mapArtNoteText}</p>
        </section>
      ) : null}
      {groups.length === 0 ? (
        <p className="text-style-body text-pretty text-study-faint">Every layer is turned off. Turn one on under Layers to list what it shows.</p>
      ) : (
        <>
          {groups.length > 1 ? (
            <nav aria-labelledby={navigationId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 id={navigationId} className="text-style-label">In this list</h2>
              {groups.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => jumpTo(group.id)}
                  className="rounded-sm text-style-body text-study-text underline decoration-study-ink/20 underline-offset-2 hover:decoration-study-ink/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                >
                  {group.heading}
                </button>
              ))}
            </nav>
          ) : null}
          {groups.map((group) => (
            <section key={group.id} aria-labelledby={`atlas-list-${group.id}`} className="grid min-w-0 gap-1 scroll-mt-4">
              <h2
                id={`atlas-list-${group.id}`}
                ref={(node) => { groupHeadings.current.set(group.id, node) }}
                tabIndex={-1}
                className="text-style-section text-study-ink focus:outline-none"
              >
                {group.heading}
              </h2>
              <p className="text-style-meta tabular-nums">{group.countLabel}</p>
              {group.content}
            </section>
          ))}
        </>
      )}
    </div>
  )
}

function WorldLayerTable({ cap = MAX_STRUCTURED_WORLD_ROWS, caption, columns, emptyNote, features, heading, nameHeader, note, onShowOnMap, selectedFeatureId, withMarks = false }: {
  cap?: number
  caption: string
  columns: readonly WorldColumn[]
  // Honest empty-state wording: a layer with nothing here must state that the sources are
  // incomplete rather than implying the place had no history.
  emptyNote?: string
  features: readonly WorldFeature[]
  heading: string
  nameHeader: string
  // One line that holds for every row (the map a layer is drawn from, its coverage).
  note?: string
  onShowOnMap: (feature: WorldFeature) => void
  selectedFeatureId: string | null
  // Each name beside the mark its row wears on the map (settlement-marks.ts).
  withMarks?: boolean
}) {
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([])
  const rows = features.slice(0, cap)
  const selectedIndex = rows.findIndex((feature) => feature.id === selectedFeatureId)
  // Roving tabindex tracks keyboard FOCUS, not selection, so arrow keys walk the whole table
  // without moving the shared selection; focus realigns to the selected row when it changes.
  const [focusedIndex, setFocusedIndex] = useState(selectedIndex === -1 ? 0 : selectedIndex)
  // Realign on selection OR feature-set change so a scene change never leaves the roving index
  // stranded past the new list.
  useEffect(() => { setFocusedIndex(selectedIndex >= 0 ? selectedIndex : 0) }, [selectedIndex, features])
  const rovingIndex = Math.min(focusedIndex, Math.max(rows.length - 1, 0))

  const focusIndex = (index: number) => {
    const clamped = Math.min(Math.max(index, 0), rows.length - 1)
    setFocusedIndex(clamped)
    rowRefs.current[clamped]?.focus()
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTableSectionElement>) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); focusIndex(rovingIndex + 1) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); focusIndex(rovingIndex - 1) }
    else if (event.key === 'Home') { event.preventDefault(); focusIndex(0) }
    else if (event.key === 'End') { event.preventDefault(); focusIndex(rows.length - 1) }
  }

  if (features.length === 0) {
    return <p className="text-style-body text-pretty text-study-faint">{emptyNote ?? 'Nothing here for this year. Try another year or move the map.'}</p>
  }

  return (
    <div className="grid min-w-0 gap-1">
      {note ? <p className="text-style-meta text-pretty">{note}</p> : null}
      {features.length > rows.length ? (
        <p className="text-style-meta text-pretty">
          Showing the first {rows.length.toLocaleString('en-US')} of {features.length.toLocaleString('en-US')}.
        </p>
      ) : null}
      <div className="overflow-x-auto">
        <table className="mt-3 w-full min-w-max text-left">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b panel-divider text-style-body text-study-muted">
              <th scope="col" className="py-2 pr-3 whitespace-nowrap">{nameHeader}</th>
              {columns.map((column) => (
                <th key={column.header} scope="col" className="py-2 pr-3 whitespace-nowrap">{column.header}</th>
              ))}
            </tr>
          </thead>
          <tbody onKeyDown={handleKeyDown} className="divide-y divide-study-ink/8">
            {rows.map((feature, index) => (
              <tr
                key={feature.id}
                aria-selected={feature.id === selectedFeatureId}
                className={feature.id === selectedFeatureId ? 'bg-study-accent-soft' : index % 2 === 1 ? 'bg-study-ink/2' : undefined}
              >
                <td className="py-1 pr-3 whitespace-nowrap">
                  <button
                    ref={(node) => { rowRefs.current[index] = node }}
                    type="button"
                    tabIndex={index === rovingIndex ? 0 : -1}
                    aria-label={`${feature.properties.name} — show on the map`}
                    onFocus={() => setFocusedIndex(index)}
                    onClick={() => onShowOnMap(feature)}
                    className="flex min-h-11 w-full items-center gap-2 rounded-sm text-left text-style-body text-study-ink underline decoration-study-ink/20 underline-offset-2 hover:decoration-study-ink/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent"
                  >
                    {withMarks ? <RowMark feature={feature} /> : null}
                    {feature.properties.name}
                  </button>
                </td>
                {columns.map((column) => (
                  <td
                    key={column.header}
                    className={mergeClassNames(
                      'py-2 pr-3 text-style-body whitespace-nowrap text-study-text',
                      column.numeric && 'tabular-nums',
                    )}
                  >
                    {column.value(feature)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function RowMark({ feature }: { feature: WorldFeature }) {
  const mark = mapMarkOfFeature(feature)
  return mark ? <MapMarkSymbol mark={mark} /> : <span aria-hidden="true" className="size-5 shrink-0" />
}

// The live layer's named features in view, with what kind each is and its recorded dates:
// the structured equivalent of the OpenHistoricalMap detail drawn on the map.
function LiveDetailTable({ attribution, features }: { attribution: string | null; features: readonly OhmFeature[] }) {
  const named = features.filter((feature) => ohmFeatureName(feature.properties) !== null)
  const unnamed = features.length - named.length
  const rows = named.slice(0, MAX_LIVE_ROWS)
  return (
    <div className="grid min-w-0 gap-1">
      <p className="text-style-meta text-pretty">
        Roads, rivers and towns from OpenHistoricalMap, online.
        {unnamed > 0 ? ` ${unnamed.toLocaleString('en-US')} have no name.` : ''}
        {named.length > MAX_LIVE_ROWS ? ` Showing the first ${MAX_LIVE_ROWS} named.` : ''}
        {attribution ? ` ${attribution}` : ''}
      </p>
      {rows.length === 0 ? (
        <p className="text-style-body text-pretty text-study-faint">No named live detail here for this year. Move the map or zoom in.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="mt-3 w-full min-w-max text-left">
            <caption className="sr-only">Named live features drawn on the map, with their kind and recorded dates.</caption>
            <thead>
              <tr className="border-b panel-divider text-style-body text-study-muted">
                <th scope="col" className="py-2 pr-3 whitespace-nowrap">Name</th>
                <th scope="col" className="py-2 pr-3 whitespace-nowrap">Kind</th>
                <th scope="col" className="py-2 whitespace-nowrap">Recorded dates</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-study-ink/8">
              {rows.map((feature, index) => (
                <tr key={`${feature.layer}-${index}`} className="text-style-body text-study-text">
                  <td className="py-2 pr-3">{ohmFeatureName(feature.properties)}</td>
                  <td className="py-2 pr-3 text-study-muted">{ohmCategory(feature.layer).label}</td>
                  <td className="py-2 text-study-muted">{ohmFeatureDates(feature.properties) ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function stringProperty(feature: WorldFeature, key: string): string | null {
  const value = feature.properties[key]
  return typeof value === 'string' ? value : null
}

function numberProperty(feature: WorldFeature, key: string): number | null {
  const value = feature.properties[key]
  return typeof value === 'number' ? value : null
}

function booleanProperty(feature: WorldFeature, key: string): boolean {
  const value = feature.properties[key]
  return value === true || value === 1 || value === 'true'
}

function stringListProperty(feature: WorldFeature, key: string): readonly string[] {
  const value = feature.properties[key]
  if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === 'string' && entry !== '')
  if (typeof value !== 'string' || value === '') return []
  if (value.startsWith('[')) {
    try {
      const parsed = JSON.parse(value) as unknown
      if (Array.isArray(parsed)) return parsed.filter((entry): entry is string => typeof entry === 'string' && entry !== '')
    } catch {
      // A malformed list remains a single honest source value rather than disappearing.
    }
  }
  return [value]
}

function settlementPopulationObservation(feature: WorldFeature): string {
  const population = numberProperty(feature, 'population')
  if (population === null) return 'No published observation'
  const observationYear = numberProperty(feature, 'populationYear')
  return `${Math.round(population).toLocaleString('en-US')}${observationYear === null ? '' : ` in ${formatHistoricalYear(observationYear)}`}`
}

function settlementSourceSummary(feature: WorldFeature, credits: WorldScene['credits']): string {
  const sources = [
    ...stringListProperty(feature, 'sourceIds'),
    ...stringListProperty(feature, 'nameSourceIds'),
    ...stringListProperty(feature, 'capitalSourceIds'),
    stringProperty(feature, 'nameSourceId'),
    stringProperty(feature, 'populationSourceId'),
    stringProperty(feature, 'wikidataId') ? 'Wikidata' : null,
    stringProperty(feature, 'pleiadesId') ? 'Pleiades' : null,
  ].filter((entry): entry is string => typeof entry === 'string' && entry !== '')
  const creditLabels = new Map(credits.map((credit) => [credit.id, credit.label]))
  const labels = sources.map((sourceId) => creditLabels.get(sourceId) ?? readerSourceLabel(sourceId))
  return [...new Set(labels)].join(', ') || 'No source is recorded'
}

function readerSourceLabel(sourceId: string): string {
  if (sourceId === 'chandler') return 'Chandler city populations'
  if (sourceId === 'modelski-ancient') return 'Modelski ancient city populations'
  if (sourceId === 'modelski-modern') return 'Modelski modern city populations'
  if (sourceId === 'natural-earth-populated-places') return 'Natural Earth populated places'
  if (sourceId === 'settlement-claims') return 'Reviewed settlement records'
  if (sourceId.startsWith('wikidata')) return 'Wikidata'
  if (sourceId.startsWith('pleiades')) return 'Pleiades'
  if (sourceId.startsWith('ssb-')) return 'Statistics Norway'
  if (sourceId.startsWith('snl-')) return 'Store norske leksikon'
  if (sourceId.startsWith('oslo-')) return 'City of Oslo'
  if (sourceId.startsWith('reba-')) return 'Reba, Reitsma, and Seto'
  return 'Additional reviewed source'
}
