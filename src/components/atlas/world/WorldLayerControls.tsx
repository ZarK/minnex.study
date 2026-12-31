import { useId, useState, type ReactNode } from 'react'

import { ATLAS_LAYER_ICONS } from '../../../domain/category-icons'
import {
  EARTH_SURFACE_MANIFEST,
  craftCapabilityDescription,
  craftCapabilityLabel,
  resolveCraftSettingKeys,
  resolveOverviewSlots,
  surfaceSupportsSlot,
  type SurfaceCraftCapabilities,
  type SurfaceLayerSlotDescriptor,
  type SurfaceManifest,
} from '../../../domain/surface-manifest'
import type { SettlementPackAvailability, WorldLayerId } from '../../../domain/world-atlas'
import { CategoryIcon, type CategoryIconName } from '../../icons/CategoryIcon'
import { mergeClassNames } from '../../merge-class-names'
import { Button, Chip, TimeBadge, Toggle } from '../../primitives'
import type { WorldBasemapStyle } from './basemap-styles'
import {
  DEFAULT_ATLAS_CRAFT_SETTINGS,
  type AtlasCraftSettingKey,
  type AtlasCraftSettings,
} from './atlas-craft-overlays'
import type { LayerBlendMode, LayerPreset, LayerStudioState } from './layer-studio'
import type { MapArtPartVisibility } from './map-art-layers'
import {
  MAP_ART_LABEL,
  MAP_ART_PART_DESCRIPTIONS,
  MAP_ART_PART_LABELS,
  MAP_ART_PARTS,
  WORLD_LAYER_LABELS,
  isWorldLayerVisible,
  type MapArtPart,
} from './map-key'
import { MapMarkSymbol } from './MapMarkSymbol'
import { TRACE_COLORS } from './trace-areas'
import { formatStrengthPercent } from './world-layer-opacity'

export const ATLAS_CRAFT_SECTION_LABEL = 'Engraved atlas details'

export interface WorldLayerSceneCounts {
  territories?: number
  settlements?: number
  landmarks?: number
  activitySamples?: number
  landUseRegions?: number
  biomes?: number
  periodLandUse?: number
}

export interface WorldLayerControlsProperties {
  // Active surface manifest (defaults to Earth).
  surfaceManifest?: SurfaceManifest
  // The map's look.
  basemaps: readonly WorldBasemapStyle[]
  activeBasemapId: string
  onSelectBasemap: (basemapId: string) => void
  // The world layers.
  visibility: Readonly<Partial<Record<WorldLayerId, boolean>>>
  onToggleLayer: (layerId: WorldLayerId, visible: boolean) => void
  settlementPackAvailability: SettlementPackAvailability | null
  environmentInstalled: boolean
  landmarksPackInstalled?: boolean | null
  sceneCounts?: WorldLayerSceneCounts | null
  // Opens the Library, where optional map packs are added.
  onOpenLibrary: (item: string) => void
  // "Places from my books".
  bookPlaces: { enabled: boolean; count: number | null; loading: boolean; problem: string | null; onToggle: (enabled: boolean) => void }
  includeUndatedPlaces: boolean
  onIncludeUndatedPlacesChange: (include: boolean) => void
  // The finds' colour, so they stand out from the map style.
  traceColor: { value: string | null; onChange: (colorId: string | null) => void }
  // Today's borders: a choice in historical years; always drawn for today and after the last
  // mapped year, when the realms layer itself becomes today's countries.
  todayBorders: { checked: boolean; alwaysShown: boolean; onChange: (on: boolean) => void }
  // Choosing landscapes rather than realms when clicking open ground.
  landscapeLens: { active: boolean; onChange: (active: boolean) => void }
  // The engraved map art and its parts. Availability is null until the pack has answered; the
  // decorations also need the city and settlement art pack.
  mapArt: {
    availability: 'installed' | 'not-installed' | null
    decorationsAvailability: 'installed' | 'not-installed' | null
    onPhotoBackground: boolean
    on: boolean
    parts: MapArtPartVisibility
    onToggle: (on: boolean) => void
    onTogglePart: (part: MapArtPart, on: boolean) => void
  }
  // Built-in offline handcrafted atlas engraving details — always available even without the
  // optional held art packs. Optional so existing callers compile unchanged until wired.
  atlasCraft?: {
    settings: AtlasCraftSettings
    onPhotoBackground?: boolean
    onToggle: (key: AtlasCraftSettingKey, on: boolean) => void
  }
  // One line per layer saying where it comes from.
  sourceLines: Readonly<Record<WorldLayerId, string>>
  snapshotLabels: Readonly<Partial<Record<WorldLayerId, string | null>>>
  // Presets & mixer state.
  presets: readonly LayerPreset[]
  studioState: LayerStudioState
  onApplyPreset: (preset: LayerPreset) => void
  onSavePreset: (name: string) => void
  savingPreset: boolean
  opacity: Readonly<Partial<Record<WorldLayerId, number>>>
  onLayerOpacityChange: (layerId: WorldLayerId, opacity: number) => void
  blends: Readonly<Partial<Record<WorldLayerId, LayerBlendMode>>>
  onLayerBlendChange: (layerId: WorldLayerId, blend: LayerBlendMode) => void
  terrain: { on: boolean; available: boolean; onChange: (on: boolean) => void }
  satellite: { on: boolean; available: boolean; onChange: (on: boolean) => void }
  backgroundConsole: ReactNode
  liveDetail: {
    available: boolean
    enabled: boolean
    mode?: 'online' | 'offline'
    status: 'online' | 'checking' | 'unavailable' | 'unchecked' | null
    attribution: string | null
    boundariesInstalled?: boolean
    offlinePackMaxZoom?: number | null
    onToggle: (enabled: boolean) => void
    onRecheck: () => void
  }
}

const LIVE_STATUS_TEXT: Record<'checking' | 'online' | 'unavailable' | 'unchecked', string> = {
  checking: 'Checking connection…',
  online: 'Connected',
  unavailable: 'Not reachable right now. Your own maps keep working.',
  unchecked: 'Uses internet while on',
}

function formatInViewCount(count: number | undefined, singular: string, plural: string): string | null {
  if (typeof count !== 'number' || !Number.isFinite(count)) return null
  return `${count.toLocaleString('en-US')} ${count === 1 ? singular : plural}`
}

// Visual map style selector strip shown at the top of Tab 1 (Overview).
export function MapStyleSelector({
  activeBasemapId,
  basemaps,
  onSelectBasemap,
}: {
  activeBasemapId: string
  basemaps: readonly WorldBasemapStyle[]
  onSelectBasemap: (basemapId: string) => void
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-style-label">Map style</legend>
      <div className="grid grid-cols-3 gap-2">
        {basemaps.map((style) => {
          const active = style.id === activeBasemapId
          return (
            <button
              key={style.id}
              type="button"
              aria-pressed={active}
              aria-describedby={`basemap-${style.id}-description`}
              onClick={() => onSelectBasemap(style.id)}
              className={mergeClassNames(
                'grid min-w-0 justify-items-center gap-1 rounded-lg p-1.5 text-style-meta font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-study-accent',
                active
                  ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/35 shadow-[0_1px_2px_rgb(42_33_24/.08)]'
                  : 'bg-study-surface text-study-text inset-ring inset-ring-study-ink/10 hover:bg-study-elevated/70 hover:text-study-ink',
              )}
            >
              <span aria-hidden="true" className="grid h-6 w-full grid-cols-[1.2fr_2fr_0.8fr] overflow-hidden rounded-md inset-ring inset-ring-study-ink/15">
                <span style={{ backgroundColor: style.colors.water }} />
                <span style={{ backgroundColor: style.colors.land }} />
                <span style={{ backgroundColor: style.colors.corpusAccent }} />
              </span>
              <span>{style.label}</span>
            </button>
          )
        })}
      </div>
      {basemaps.map((style) => (
        <p key={style.id} id={`basemap-${style.id}-description`} className={style.id === activeBasemapId ? 'text-style-meta text-pretty' : 'sr-only'}>
          {style.description}
        </p>
      ))}
    </fieldset>
  )
}

// Responsive 2-column semantic layer card grid for Tab 1 (Overview), driven declaratively
// by SurfaceManifest so non-Earth surfaces omit slots they do not declare.
export function SemanticOverviewGrid(properties: {
  surfaceManifest?: SurfaceManifest
  basemaps: readonly WorldBasemapStyle[]
  activeBasemapId: string
  visibility: Readonly<Partial<Record<WorldLayerId, boolean>>>
  opacity: Readonly<Partial<Record<WorldLayerId, number>>>
  snapshotLabels: Readonly<Partial<Record<WorldLayerId, string | null>>>
  sceneCounts?: WorldLayerSceneCounts | null
  settlementPackAvailability: SettlementPackAvailability | null
  environmentInstalled: boolean
  landmarksPackInstalled?: boolean | null
  onToggleLayer: (layerId: WorldLayerId, visible: boolean) => void
  onOpenLibrary: (item: string) => void
  bookPlaces: WorldLayerControlsProperties['bookPlaces']
  includeUndatedPlaces: boolean
  onIncludeUndatedPlacesChange: (include: boolean) => void
  traceColor: WorldLayerControlsProperties['traceColor']
  todayBorders: WorldLayerControlsProperties['todayBorders']
  landscapeLens: WorldLayerControlsProperties['landscapeLens']
  liveDetail: WorldLayerControlsProperties['liveDetail']
}) {
  const {
    activeBasemapId,
    basemaps,
    bookPlaces,
    environmentInstalled,
    includeUndatedPlaces,
    landscapeLens,
    landmarksPackInstalled,
    liveDetail,
    onIncludeUndatedPlacesChange,
    onOpenLibrary,
    onToggleLayer,
    opacity,
    sceneCounts,
    settlementPackAvailability,
    snapshotLabels,
    surfaceManifest = EARTH_SURFACE_MANIFEST,
    todayBorders,
    traceColor,
    visibility,
  } = properties

  const overviewSlots = resolveOverviewSlots(surfaceManifest)
  const visible = (layerId: WorldLayerId) => isWorldLayerVisible(layerId, visibility)
  const citiesInstalled = settlementPackAvailability === 'installed'

  const renderSlotCard = (slot: SurfaceLayerSlotDescriptor) => {
    switch (slot.slotId) {
      case 'polities': {
        const on = visible('territories')
        const countLabel = formatInViewCount(sceneCounts?.territories, 'realm', 'realms')
        return (
          <SemanticLayerCard
            key={slot.slotId}
            slotId={slot.slotId}
            active={on}
            header={(
              <CardToggleHeader
                icon={ATLAS_LAYER_ICONS.territories}
                label={slot.label || WORLD_LAYER_LABELS.territories}
                checked={on}
                strengthLabel={on ? formatStrengthPercent(opacity.territories ?? 0.5) : undefined}
                onChange={(next) => onToggleLayer('territories', next)}
                name="slot-polities"
              />
            )}
            badges={(
              <>
                <TimeBadge behavior={slot.timeBehavior} />
                {on && countLabel ? <Chip>{countLabel}</Chip> : null}
              </>
            )}
          />
        )
      }

      case 'settlements': {
        const on = visible('settlements')
        const countLabel = formatInViewCount(sceneCounts?.settlements, 'city', 'cities')
        if (!citiesInstalled && settlementPackAvailability !== null) {
          return (
            <SemanticLayerCard
              key={slot.slotId}
              slotId={slot.slotId}
              active={false}
              header={(
                <InstallRow
                  icon={ATLAS_LAYER_ICONS.settlements}
                  item="world-settlements"
                  label={slot.label || WORLD_LAYER_LABELS.settlements}
                  action={settlementPackAvailability === 'not-installed' ? 'Download Cities through time' : 'Check Cities through time'}
                  note={settlementPackAvailability === 'not-installed' ? 'Cities and capitals that change with the year.' : 'Cities through time is not ready yet.'}
                  onOpenLibrary={onOpenLibrary}
                />
              )}
              badges={(
                <>
                  <TimeBadge behavior={slot.timeBehavior} />
                  <Chip>Not installed</Chip>
                </>
              )}
            />
          )
        }
        return (
          <SemanticLayerCard
            key={slot.slotId}
            slotId={slot.slotId}
            active={on}
            header={(
              <CardToggleHeader
                swatch={<MapMarkSymbol mark="capital" size={16} scale={1.3} />}
                label={slot.label || WORLD_LAYER_LABELS.settlements}
                checked={on}
                strengthLabel={on ? formatStrengthPercent(opacity.settlements ?? 1) : undefined}
                onChange={(next) => onToggleLayer('settlements', next)}
                name="slot-settlements"
              />
            )}
            badges={(
              <>
                <TimeBadge behavior={slot.timeBehavior} />
                {on && countLabel ? <Chip>{countLabel}</Chip> : null}
              </>
            )}
          />
        )
      }

      case 'sites': {
        const on = visible('landmarks')
        const countLabel = formatInViewCount(sceneCounts?.landmarks, 'place', 'places')
        return (
          <SemanticLayerCard
            key={slot.slotId}
            slotId={slot.slotId}
            active={on || bookPlaces.enabled}
            spanWide
            header={(
              <CardToggleHeader
                swatch={<MapMarkSymbol mark="dig" size={16} scale={1.9} />}
                label={slot.label || WORLD_LAYER_LABELS.landmarks}
                checked={on}
                strengthLabel={on ? formatStrengthPercent(opacity.landmarks ?? 1) : undefined}
                onChange={(next) => onToggleLayer('landmarks', next)}
                name="slot-sites"
              />
            )}
            badges={(
              <>
                <TimeBadge behavior={slot.timeBehavior} />
                {on && countLabel ? <Chip>{countLabel}</Chip> : null}
              </>
            )}
          >
            <div className="grid border-t panel-divider pt-1.5">
              <LayerCheck
                icon={ATLAS_LAYER_ICONS['context-places']}
                label="Places from my books"
                checked={bookPlaces.enabled}
                onChange={bookPlaces.onToggle}
                secondary={bookPlaces.problem
                  ?? (bookPlaces.loading
                    ? 'Finding the places in your books…'
                    : bookPlaces.enabled && bookPlaces.count !== null
                      ? `${bookPlaces.count.toLocaleString('en-US')} places, drawn as small warm dots.`
                      : 'Every place your books name that has a known location.')}
              />
              {on ? (
                <LayerCheck
                  label="Include undated places"
                  checked={includeUndatedPlaces}
                  onChange={onIncludeUndatedPlacesChange}
                  secondary="Places with no recorded date, or no recorded beginning, show in every year."
                />
              ) : null}
              {landmarksPackInstalled === false ? (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-style-meta">
                  <span>Add 570 worldwide landmarks from Wikidata.</span>
                  <button
                    type="button"
                    onClick={() => onOpenLibrary('world-landmarks')}
                    className="rounded-sm font-medium text-study-accent-text underline underline-offset-2 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                  >
                    Open in Library
                  </button>
                </div>
              ) : null}
            </div>
          </SemanticLayerCard>
        )
      }

      case 'environment': {
        // Earth's living-landscapes / Land use overlay is disabled for 0.9.0; custom
        // worlds render their own environment slot through the custom-surface branch above.
        return null
      }

      case 'traces': {
        const on = visible('activity')
        const countLabel = formatInViewCount(sceneCounts?.activitySamples, 'find', 'finds')
        return (
          <SemanticLayerCard
            key={slot.slotId}
            slotId={slot.slotId}
            active={on}
            header={(
              <CardToggleHeader
                icon={ATLAS_LAYER_ICONS.activity}
                label={slot.label || WORLD_LAYER_LABELS.activity}
                checked={on}
                strengthLabel={on ? formatStrengthPercent(opacity.activity ?? 0.45) : undefined}
                onChange={(next) => onToggleLayer('activity', next)}
                name="slot-traces"
              />
            )}
            badges={(
              <>
                <TimeBadge behavior={slot.timeBehavior} />
                {on && countLabel ? <Chip>{countLabel}</Chip> : null}
              </>
            )}
          >
            <p className="text-style-meta text-pretty">Coverage is uneven, strongest in Europe.</p>
            {on ? (
              <div className="border-t panel-divider pt-1.5">
                <TraceColorChoice
                  value={traceColor.value}
                  onChange={traceColor.onChange}
                  ink={basemaps.find((style) => style.id === activeBasemapId)?.colors.traceInk ?? null}
                />
              </div>
            ) : null}
          </SemanticLayerCard>
        )
      }

      case 'detail-network': {
        if (!liveDetail.available) return null
        const offlineMode = liveDetail.mode === 'offline'
        const statusText = offlineMode
          ? 'Offline ready'
          : liveDetail.status === 'online'
            ? 'Online'
            : liveDetail.status === 'checking'
              ? 'Checking'
              : liveDetail.status === 'unavailable'
                ? 'Offline'
                : 'Online'
        return (
          <SemanticLayerCard
            key={slot.slotId}
            slotId={slot.slotId}
            active={liveDetail.enabled}
            header={(
              <CardToggleHeader
                icon={slot.icon}
                label={offlineMode ? 'OpenHistoricalMap (offline)' : 'Live historical detail'}
                checked={liveDetail.enabled}
                onChange={liveDetail.onToggle}
                name="slot-detail-network"
              />
            )}
            badges={(
              <>
                <TimeBadge behavior={slot.timeBehavior} />
                <Chip active={liveDetail.enabled && offlineMode}>{statusText}</Chip>
              </>
            )}
          >
            <p className="text-style-meta text-pretty">
              {offlineMode
                ? 'Historical borders, roads, rivers and towns from your installed OpenHistoricalMap pack.'
                : `Roads, rivers and towns from OpenHistoricalMap. ${LIVE_STATUS_TEXT[liveDetail.status ?? 'unchecked']}`}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {!offlineMode && liveDetail.enabled && liveDetail.status === 'unavailable' ? (
                <Button size="compact" tone="secondary" onClick={liveDetail.onRecheck}>Check again</Button>
              ) : null}
              {!offlineMode ? (
                <button
                  type="button"
                  onClick={() => onOpenLibrary('ohm-offline')}
                  className="rounded-sm text-style-meta font-medium text-study-accent-text underline underline-offset-2 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                >
                  Open in Library
                </button>
              ) : null}
            </div>
          </SemanticLayerCard>
        )
      }

      case 'reference-frame': {
        return (
          <SemanticLayerCard
            key={slot.slotId}
            slotId={slot.slotId}
            active={todayBorders.checked}
            header={(
              <LayerCheck
                icon={ATLAS_LAYER_ICONS['todays-borders']}
                label="Today’s borders"
                checked={todayBorders.checked}
                disabled={todayBorders.alwaysShown}
                onChange={todayBorders.onChange}
                name="today-borders-reference"
                secondary={todayBorders.alwaysShown
                  ? 'Always shown for today’s map.'
                  : 'Present-day national lines, not historical realms.'}
              />
            )}
            badges={<TimeBadge behavior={slot.timeBehavior} />}
          />
        )
      }

      default: {
        // Generic declarative fallback for non-Earth custom surfaces.
        return (
          <SemanticLayerCard
            key={slot.slotId}
            slotId={slot.slotId}
            active={false}
            header={(
              <div className="flex items-center gap-2 text-style-body font-medium text-study-ink">
                <CategoryIcon name={slot.icon} className="size-4 shrink-0 text-study-muted" />
                <span>{slot.label}</span>
              </div>
            )}
            badges={<TimeBadge behavior={slot.timeBehavior} />}
          >
            {slot.description ? <p className="text-style-meta text-pretty">{slot.description}</p> : null}
            {(() => {
              const pack = slot.libraryPack
              if (!pack) return null
              return (
                <button
                  type="button"
                  onClick={() => onOpenLibrary(pack.id)}
                  className="justify-self-start rounded-sm text-style-meta font-medium text-study-accent-text underline underline-offset-2 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                >
                  {pack.actionLabel}
                </button>
              )
            })()}
          </SemanticLayerCard>
        )
      }
    }
  }

  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-style-label">On the map</legend>
      <div className="grid grid-cols-1 gap-2.5 @[30rem]:grid-cols-2">
        {overviewSlots.map((slot) => renderSlotCard(slot))}
      </div>
    </fieldset>
  )
}

function SemanticLayerCard({ active, badges, children, header, slotId, spanWide = false }: {
  active: boolean
  badges?: ReactNode
  children?: ReactNode
  header: ReactNode
  slotId: string
  spanWide?: boolean
}) {
  return (
    <div
      data-semantic-slot={slotId}
      className={mergeClassNames(
        'grid content-start gap-2 rounded-lg p-3 transition-colors duration-150 motion-reduce:transition-none',
        spanWide && '@[30rem]:col-span-2',
        active
          ? 'bg-study-surface inset-ring inset-ring-study-ink/14 shadow-[0_1px_2px_rgb(42_33_24/.08)]'
          : 'bg-study-elevated/45 inset-ring inset-ring-study-ink/8',
      )}
    >
      {header}
      {badges ? <div className="flex flex-wrap items-center gap-1.5">{badges}</div> : null}
      {children}
    </div>
  )
}

function CardToggleHeader({ checked, icon, label, name, onChange, strengthLabel, swatch }: {
  checked: boolean
  icon?: CategoryIconName
  label: string
  name: string
  onChange: (checked: boolean) => void
  strengthLabel?: string
  swatch?: ReactNode
}) {
  const iconElement = swatch ?? (icon ? <CategoryIcon name={icon} aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-study-muted" /> : null)
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <Toggle
          className="items-center gap-2"
          icon={iconElement}
          checked={checked}
          onChange={onChange}
          label={label}
          name={name}
        />
      </div>
      {strengthLabel ? (
        <span className="shrink-0 text-style-meta tabular-nums text-study-muted">{strengthLabel}</span>
      ) : null}
    </div>
  )
}

// The finds' colour: the map style's own ink or a strong ink of the reader's choosing.
export function TraceColorChoice({ ink, onChange, value }: { ink: string | null; onChange: (colorId: string | null) => void; value: string | null }) {
  const current = TRACE_COLORS.some((color) => color.id === value) ? value : 'map'
  return (
    <fieldset className="grid gap-1.5 py-1">
      <legend className="mb-1 text-style-meta font-medium text-study-ink">Colour of finds</legend>
      <div className="flex flex-wrap gap-1.5">
        {TRACE_COLORS.map((color) => {
          const active = color.id === current
          return (
            <button
              key={color.id}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(color.id === 'map' ? null : color.id)}
              className={mergeClassNames(
                'inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-style-meta transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-study-accent',
                active ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/30' : 'text-study-text inset-ring inset-ring-study-ink/12 hover:bg-study-ink/5',
              )}
            >
              <span aria-hidden="true" className="size-3.5 rounded-full inset-ring inset-ring-study-ink/20" style={{ backgroundColor: color.hex ?? ink ?? undefined }} />
              {color.label}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}

const ATLAS_CRAFT_ICONS: Readonly<Record<AtlasCraftSettingKey, CategoryIconName>> = {
  waterLines: 'droplets',
  coastalRipples: 'pen-line',
  decals: 'sailboat',
  graticule: 'globe',
}

const ATLAS_CRAFT_INPUT_NAMES: Readonly<Record<AtlasCraftSettingKey, string>> = {
  waterLines: 'atlas-craft-water-lines',
  coastalRipples: 'atlas-craft-coastal-ripples',
  decals: 'atlas-craft-decals',
  graticule: 'atlas-craft-graticule',
}

// Always-available offline handcrafted copperplate atlas details (water laid lines, coastal
// ripples, period sea decals & compass rose, and water-only ocean graticule), dynamically
// filtered by the active surface's craftCapabilities.
export function AtlasCraftSection({
  craftCapabilities = EARTH_SURFACE_MANIFEST.craftCapabilities,
  onPhotoBackground,
  onToggle,
  settings,
}: {
  craftCapabilities?: SurfaceCraftCapabilities
  onPhotoBackground: boolean
  onToggle: (key: AtlasCraftSettingKey, on: boolean) => void
  settings: AtlasCraftSettings
}) {
  const enabledKeys = resolveCraftSettingKeys({
    ...EARTH_SURFACE_MANIFEST,
    craftCapabilities,
  })
  if (enabledKeys.length === 0) return null

  return (
    <fieldset className="grid gap-1">
      <legend className="mb-1 text-style-label">{ATLAS_CRAFT_SECTION_LABEL}</legend>
      {onPhotoBackground ? (
        <p className="mb-1 text-style-meta text-pretty">Hidden while Satellite imagery is on. Drawn on the atlas map.</p>
      ) : null}
      <div className="grid grid-cols-1 gap-x-3 @[30rem]:grid-cols-2">
        {enabledKeys.map((key) => (
          <LayerCheck
            key={key}
            icon={ATLAS_CRAFT_ICONS[key]}
            label={craftCapabilityLabel(key, craftCapabilities)}
            checked={settings[key]}
            onChange={(on) => onToggle(key, on)}
            name={ATLAS_CRAFT_INPUT_NAMES[key]}
            secondary={craftCapabilityDescription(key, craftCapabilities)}
          />
        ))}
      </div>
    </fieldset>
  )
}

const MAP_ART_PART_ICONS: Readonly<Record<MapArtPart, CategoryIconName>> = {
  sea: ATLAS_LAYER_ICONS['map-art-sea'],
  land: ATLAS_LAYER_ICONS['map-art-land'],
  terrain: ATLAS_LAYER_ICONS['map-art-terrain'],
  decor: ATLAS_LAYER_ICONS['map-art-decor'],
}

// The engraved map art: one row that turns it on, and while it is on, a row for each part. A
// part keeps its choice while the art is off.
export function MapArtRows({ mapArt }: { mapArt: WorldLayerControlsProperties['mapArt'] }) {
  // The art packs are not offered in the Library yet, so the map offers them only once they are here.
  if (mapArt.availability === 'not-installed') return null
  const decorationsMissing = mapArt.decorationsAvailability === 'not-installed'
  const anyPart = MAP_ART_PARTS.some((part) => mapArt.parts[part] && !(part === 'decor' && decorationsMissing))
  const secondary = !mapArt.on
    ? 'Seas, vegetation and hills drawn like an old engraved atlas.'
    : mapArt.onPhotoBackground
      ? 'Hidden while Satellite imagery is on. It is drawn on the atlas map.'
      : anyPart
        ? 'Artistic density, not a survey.'
        : 'Turn on a part below to draw it.'
  return (
    <div className="grid">
      <LayerCheck
        icon={ATLAS_LAYER_ICONS['map-art']}
        label={MAP_ART_LABEL}
        checked={mapArt.on}
        onChange={mapArt.onToggle}
        name="map-art"
        secondary={secondary}
      />
      {mapArt.on ? (
        <fieldset aria-label={`${MAP_ART_LABEL} parts`} className="ml-7 grid border-l panel-divider pl-3">
          {MAP_ART_PARTS.map((part) => (part === 'decor' && decorationsMissing ? null : (
            <LayerCheck
              key={part}
              icon={MAP_ART_PART_ICONS[part]}
              label={MAP_ART_PART_LABELS[part]}
              checked={mapArt.parts[part]}
              onChange={(on) => mapArt.onTogglePart(part, on)}
              name={`map-art-${part}`}
              secondary={MAP_ART_PART_DESCRIPTIONS[part]}
            />
          )))}
        </fieldset>
      ) : null}
    </div>
  )
}

export function LayerCheck({ checked, disabled = false, icon, label, name, onChange, secondary, swatch }: {
  checked: boolean
  disabled?: boolean
  icon?: CategoryIconName
  // The layer's own map mark, in place of an icon.
  swatch?: ReactNode
  label: string
  name?: string
  onChange: (checked: boolean) => void
  secondary?: string | null
}) {
  const descriptionId = useId()
  // The whole line is the control: a press anywhere on it toggles the box, and the line shows
  // the hover and the keyboard focus. Enter toggles as well as Space.
  return (
    <label
      className={mergeClassNames(
        '-mx-2 flex min-h-11 items-start gap-3 rounded-lg px-2 py-1.5 outline-offset-0 has-focus-visible:outline-2 has-focus-visible:outline-study-accent',
        disabled ? 'cursor-default' : 'cursor-pointer hover:bg-study-ink/5',
      )}
    >
      <input
        type="checkbox"
        name={name}
        checked={checked}
        disabled={disabled}
        aria-describedby={secondary ? descriptionId : undefined}
        onChange={(event) => onChange(event.target.checked)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || disabled) return
          event.preventDefault()
          onChange(!checked)
        }}
        className="mt-0.5 size-4 shrink-0 accent-study-accent focus:outline-none"
      />
      <span className="grid min-w-0 gap-0.5">
        <span className="flex items-center gap-2 text-style-body text-study-ink">
          {swatch ?? (icon ? <CategoryIcon name={icon} aria-hidden="true" className="size-4 shrink-0 text-study-muted" /> : null)}
          {label}
        </span>
        {secondary ? <span id={descriptionId} className="text-style-meta text-pretty">{secondary}</span> : null}
      </span>
    </label>
  )
}

export function InstallRow({ action, icon, item, label, note, onOpenLibrary }: {
  action: string
  icon: CategoryIconName
  /** The Library item the action opens. */
  item: string
  label: string
  note: string
  onOpenLibrary: (item: string) => void
}) {
  return (
    <div className="flex min-h-11 items-start gap-2.5 py-1">
      <CategoryIcon name={icon} aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-study-muted" />
      <div className="grid min-w-0 gap-0.5">
        <p className="text-style-body font-medium text-study-faint">{label}</p>
        <p className="text-style-meta text-pretty">{note}</p>
        <button
          type="button"
          onClick={() => onOpenLibrary(item)}
          className="justify-self-start rounded-sm text-style-meta font-medium text-study-accent-text underline underline-offset-2 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
        >
          {action}
        </button>
      </div>
    </div>
  )
}

// Standalone compact wrapper preserved for any direct consumer of WorldLayerControls.
export function WorldLayerControls(properties: WorldLayerControlsProperties) {
  const {
    activeBasemapId,
    atlasCraft,
    basemaps,
    mapArt,
    onSelectBasemap,
    surfaceManifest = EARTH_SURFACE_MANIFEST,
  } = properties
  const [localCraftSettings, setLocalCraftSettings] = useState<AtlasCraftSettings>(() => ({ ...DEFAULT_ATLAS_CRAFT_SETTINGS }))
  const craftSettings = atlasCraft?.settings ?? localCraftSettings
  const handleCraftToggle = (key: AtlasCraftSettingKey, on: boolean) => {
    if (atlasCraft) atlasCraft.onToggle(key, on)
    else setLocalCraftSettings((current) => ({ ...current, [key]: on }))
  }
  const craftOnPhotoBackground = atlasCraft?.onPhotoBackground ?? mapArt.onPhotoBackground

  return (
    <div className="grid gap-4">
      <MapStyleSelector basemaps={basemaps} activeBasemapId={activeBasemapId} onSelectBasemap={onSelectBasemap} />
      <SemanticOverviewGrid {...properties} surfaceManifest={surfaceManifest} />
      <AtlasCraftSection
        craftCapabilities={surfaceManifest.craftCapabilities}
        settings={craftSettings}
        onPhotoBackground={craftOnPhotoBackground}
        onToggle={handleCraftToggle}
      />
      {surfaceSupportsSlot(surfaceManifest, 'craft') ? <MapArtRows mapArt={mapArt} /> : null}
    </div>
  )
}
