import { useState } from 'react'

import { DEFAULT_TERRAIN_OPACITY, type BackgroundMapPack, type BackgroundMapSelection, type BackgroundMapSource } from '../../../domain/background-maps'
import { SourcePreviewLink } from '../../knowledge/SourcePreviewLink'
import { CategoryIcon } from '../../icons/CategoryIcon'
import { Button, Chip, Disclosure, SegmentedControl, Slider, Toggle } from '../../primitives'
import { mergeClassNames } from '../../merge-class-names'

export interface WorldBackgroundControlsProperties {
  sources: readonly BackgroundMapSource[]
  selection: BackgroundMapSelection
  layerOpacity: Readonly<Record<string, number>>
  packs: readonly BackgroundMapPack[]
  loading: boolean
  problem: string | null
  packBusy: boolean
  packProblem: string | null
  sourceProblems: Readonly<Record<string, string>>
  onSelectionChange: (selection: BackgroundMapSelection) => void
  onDismissSourceProblem: (sourceId: string) => void
  onLayerOpacityChange: (sourceId: string, opacity: number) => void
  onSaveArea: (source: BackgroundMapSource) => void
  onPackAction: (pack: BackgroundMapPack, action: 'pause' | 'resume' | 'remove') => void
  onRetry: () => void
  onOpenLibrary?: (item: string) => void
}

// The full-earth imagery sources that can serve as the map's visual foundation — also
// what the layer studio's plain "Satellite imagery" toggle resolves against.
export const FOUNDATION_IDS = new Set(['nasa-blue-marble-relief', 'nasa-blue-marble'])

export interface FoundationAndReliefSectionProperties {
  sources: readonly BackgroundMapSource[]
  selection: BackgroundMapSelection
  layerOpacity: Readonly<Record<string, number>>
  loading: boolean
  problem: string | null
  packBusy: boolean
  sourceProblems: Readonly<Record<string, string>>
  showImagery?: boolean
  showRelief?: boolean
  onSelectionChange: (selection: BackgroundMapSelection) => void
  onDismissSourceProblem: (sourceId: string) => void
  onLayerOpacityChange: (sourceId: string, opacity: number) => void
  onSaveArea: (source: BackgroundMapSource) => void
  onRetry: () => void
  onOpenLibrary?: (item: string) => void
}

// Tab 2 (Base & relief): painted atlas vs satellite/raster foundations, 3D elevation &
// hillshading, and fixed-date environmental raster overlays.
export function FoundationAndReliefSection({
  layerOpacity,
  loading,
  onDismissSourceProblem,
  onLayerOpacityChange,
  onOpenLibrary,
  onRetry,
  onSaveArea,
  onSelectionChange,
  packBusy,
  problem,
  selection,
  showImagery = true,
  showRelief = true,
  sourceProblems,
  sources,
}: FoundationAndReliefSectionProperties) {
  const foundations = sources.filter((source) => FOUNDATION_IDS.has(source.id))
  const terrain = sources.find((source) => source.category === 'terrain') ?? null
  const environments = sources.filter((source) => source.type === 'raster' && !FOUNDATION_IDS.has(source.id))
  const primary = foundations.find((source) => source.id === selection.foundationId) ?? null
  const activeEnvironmentCount = environments.filter((source) => selection.environmentVisibility[source.id] === true).length

  if (!showImagery && !showRelief) return null

  return (
    <div className="grid gap-4">
      {problem ? (
        <output className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-study-danger/8 px-3 py-2 text-style-meta text-study-danger-text">
          <span>
            {sources.length === 0
              ? 'Real backgrounds could not be checked. The downloaded atlas base is still available.'
              : 'Map-source status could not refresh. Showing the last checked list.'}
          </span>
          <Button size="compact" tone="secondary" onClick={onRetry}>Retry</Button>
        </output>
      ) : null}

      {loading && sources.length === 0 ? (
        <output className="block text-style-body text-study-faint">Loading map sources…</output>
      ) : null}

      {showImagery ? (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-style-label">Map foundation</legend>
          <div className="grid grid-cols-1 gap-2 @[28rem]:grid-cols-2">
            <FoundationCard
              icon="map"
              checked={!primary}
              label="Painted atlas"
              badge="Always offline"
              detail="Uses your chosen map style and local coastlines on this device."
              spanWide={foundations.length % 2 === 0}
              onChange={() => onSelectionChange({ ...selection, foundationId: 'local-atlas' })}
            />
            {foundations.map((source) => (
              <FoundationCard
                key={source.id}
                icon="satellite"
                checked={selection.foundationId === source.id}
                label={source.label}
                badge={source.cachedTiles > 0 ? `${source.cachedTiles.toLocaleString('en-US')} cached` : 'Online'}
                detail={source.temporal.description}
                onChange={() => onSelectionChange({ ...selection, foundationId: source.id })}
              />
            ))}
          </div>
          {primary ? (
            <div className="grid gap-2 rounded-lg bg-study-surface p-3 inset-ring inset-ring-study-ink/10">
              <div className="flex items-center justify-between gap-2">
                <span className="text-style-meta font-medium text-study-ink">{primary.label} strength</span>
                <span className="text-style-meta">{offlineLabel(primary)}</span>
              </div>
              <Slider
                label="Foundation strength"
                value={layerOpacity[primary.id] ?? 1}
                onChange={(value) => onLayerOpacityChange(primary.id, value)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <Button size="compact" tone="secondary" disabled={packBusy} onClick={() => onSaveArea(primary)}>
                  Save visible area
                </Button>
                <SourceLinks source={primary} />
              </div>
              <SourceProblem message={sourceProblems[primary.id]} onDismiss={() => onDismissSourceProblem(primary.id)} />
            </div>
          ) : null}
        </fieldset>
      ) : null}

      {showRelief ? (
        <fieldset className={mergeClassNames('grid gap-2.5', showImagery && 'border-t panel-divider pt-4')}>
          <legend className="mb-1 text-style-label">3D terrain and hillshading</legend>
          {terrain ? (
            <div className="grid gap-3 rounded-lg bg-study-surface p-3 inset-ring inset-ring-study-ink/10">
              <Toggle
                icon={<CategoryIcon name="mountain" className="mt-0.5 size-4 shrink-0 text-study-muted" />}
                checked={selection.terrainEnabled}
                onChange={(enabled) => onSelectionChange({ ...selection, terrainEnabled: enabled })}
                label="3D elevation and hillshade"
                description={terrain.offlinePack?.installed
                  ? `Offline elevation installed (${terrain.offlinePack.tier === 'low' ? 'Compact' : 'Default'}, z0–z${terrain.offlinePack.maxZoom}). Closer zooms enhance online when allowed.`
                  : 'Present-day elevation from Mapterhorn. Tiles you view are kept for later offline use.'}
                name="background-terrain"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Chip>
                    {terrain.offlinePack?.installed
                      ? `${terrain.offlinePack.tier === 'low' ? 'Compact' : 'Default'} offline (z0–z${terrain.offlinePack.maxZoom})`
                      : terrain.cachedTiles > 0
                        ? `${terrain.cachedTiles.toLocaleString('en-US')} cached tiles`
                        : 'Online or cached'}
                  </Chip>
                </div>
                {onOpenLibrary ? (
                  <button
                    type="button"
                    onClick={() => onOpenLibrary('world-terrain-relief')}
                    className="rounded-sm text-style-meta font-medium text-study-accent-text underline underline-offset-2 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                  >
                    {terrain.offlinePack?.installed ? 'Manage terrain pack' : 'Download offline terrain'}
                  </button>
                ) : null}
              </div>
              {selection.terrainEnabled ? (
                <div className="grid gap-2.5 border-t panel-divider pt-2.5">
                  <div className="grid gap-1">
                    <span className="text-style-meta text-study-text">Hillshade strength</span>
                    <Slider
                      label="Hillshade strength"
                      value={layerOpacity[terrain.id] ?? DEFAULT_TERRAIN_OPACITY}
                      onChange={(value) => onLayerOpacityChange(terrain.id, value)}
                    />
                  </div>
                  <ExaggerationRange
                    label="3D elevation height"
                    value={selection.terrainExaggeration}
                    onChange={(value) => onSelectionChange({ ...selection, terrainExaggeration: value })}
                  />
                  <SourceLinks source={terrain} />
                  <SourceProblem message={sourceProblems[terrain.id]} onDismiss={() => onDismissSourceProblem(terrain.id)} />
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex items-start gap-2.5 rounded-lg bg-study-surface p-3 inset-ring inset-ring-study-ink/10">
              <CategoryIcon name="mountain" className="mt-0.5 size-4 shrink-0 text-study-muted" />
              <div className="grid min-w-0 gap-1">
                <p className="text-style-body text-study-faint">3D elevation and hillshade</p>
                <p className="text-style-meta text-pretty">No terrain elevation source is available on this device.</p>
                {onOpenLibrary ? (
                  <button
                    type="button"
                    onClick={() => onOpenLibrary('world-terrain-relief')}
                    className="justify-self-start rounded-sm text-style-meta font-medium text-study-accent-text underline underline-offset-2 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                  >
                    Open in Library
                  </button>
                ) : null}
              </div>
            </div>
          )}
        </fieldset>
      ) : null}

      {showImagery && environments.length > 0 ? (
        <Disclosure
          heading="Fixed-date raster overlays"
          count={activeEnvironmentCount > 0 ? activeEnvironmentCount : environments.length}
          defaultOpen={activeEnvironmentCount > 0}
          className="-mx-4 border-t panel-divider"
        >
          <p className="text-style-meta text-pretty">Fixed-date global imagery layers (do not change with the timeline year). Lower layers draw on top.</p>
          <div className="grid gap-1.5">
            {environments.map((source) => {
              const visible = selection.environmentVisibility[source.id] === true
              return (
                <div key={source.id} className="grid rounded-lg bg-study-surface px-3 py-2 inset-ring inset-ring-study-ink/8">
                  <label className="flex min-h-10 cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={visible}
                      onChange={(event) => onSelectionChange({
                        ...selection,
                        environmentVisibility: { ...selection.environmentVisibility, [source.id]: event.target.checked },
                      })}
                      className="mt-0.5 size-4 shrink-0 accent-study-accent"
                    />
                    <span className="min-w-0">
                      <span className="block text-style-body text-study-ink">{source.label}</span>
                      <span className="block text-style-meta text-pretty">{source.temporal.description}</span>
                    </span>
                  </label>
                  {visible ? (
                    <div className="mt-2 ml-7 grid gap-2 border-t panel-divider pt-2">
                      <Slider
                        label={`${source.label} strength`}
                        value={layerOpacity[source.id] ?? 0.66}
                        onChange={(value) => onLayerOpacityChange(source.id, value)}
                      />
                      <SourceDateControl
                        source={source}
                        value={selection.sourceDates[source.id] ?? source.temporal.defaultDate ?? ''}
                        onChange={(date) => onSelectionChange({ ...selection, sourceDates: { ...selection.sourceDates, [source.id]: date } })}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Button size="compact" tone="secondary" disabled={packBusy} onClick={() => onSaveArea(source)}>
                          Save visible area
                        </Button>
                        <SourceLinks source={source} />
                      </div>
                      <SourceProblem message={sourceProblems[source.id]} onDismiss={() => onDismissSourceProblem(source.id)} />
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        </Disclosure>
      ) : null}
    </div>
  )
}

export interface MapCompareSectionProperties {
  sources: readonly BackgroundMapSource[]
  selection: BackgroundMapSelection
  sourceProblems: Readonly<Record<string, string>>
  onSelectionChange: (selection: BackgroundMapSelection) => void
  onDismissSourceProblem: (sourceId: string) => void
}

// Tab 3 (Mix & compare): Split / Crossfade map comparison wired directly to WorldMapCompare.
export function MapCompareSection({
  onDismissSourceProblem,
  onSelectionChange,
  selection,
  sourceProblems,
  sources,
}: MapCompareSectionProperties) {
  const rasterSources = sources.filter((source) => source.type === 'raster')
  const foundations = rasterSources.filter((source) => FOUNDATION_IDS.has(source.id))
  const environments = rasterSources.filter((source) => !FOUNDATION_IDS.has(source.id))
  const comparisonSource = selection.comparison
    ? rasterSources.find((source) => source.id === selection.comparison?.sourceId) ?? null
    : null
  const defaultCompareId = environments[0]?.id ?? foundations[0]?.id ?? rasterSources[0]?.id ?? ''

  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 text-style-label">Split and crossfade compare</legend>
      {rasterSources.length === 0 ? (
        <p className="rounded-lg bg-study-surface p-3 text-style-meta text-pretty inset-ring inset-ring-study-ink/8">
          No secondary map layers are available to compare on this surface.
        </p>
      ) : (
        <div className="grid gap-3 rounded-lg bg-study-surface p-3 inset-ring inset-ring-study-ink/10">
          <Toggle
            icon={<CategoryIcon name="columns-2" className="mt-0.5 size-4 shrink-0 text-study-muted" />}
            checked={selection.comparison !== null}
            onChange={(enabled) => onSelectionChange({
              ...selection,
              comparison: enabled
                ? { sourceId: defaultCompareId, mode: 'swipe', position: 0.5 }
                : null,
            })}
            label="Compare two map views"
            description="Place a second background over the map with a split divider or smooth crossfade."
            name="map-compare-enabled"
          />
          {(() => {
            const activeComparison = selection.comparison
            if (!activeComparison) return null
            return (
              <div className="grid gap-3 border-t panel-divider pt-3">
                <div className="grid gap-2 @[28rem]:grid-cols-[1fr_auto] @[28rem]:items-end">
                  <label className="grid min-w-0 gap-1 text-style-meta">
                    <span>Second map</span>
                    <select
                      value={comparisonSource?.id ?? ''}
                      onChange={(event) => onSelectionChange({ ...selection, comparison: { ...activeComparison, sourceId: event.target.value } })}
                      className="min-h-9 w-full min-w-0 rounded-lg bg-study-surface px-2.5 text-style-body text-study-ink inset-ring inset-ring-study-ink/15 focus-visible:outline-2 focus-visible:outline-study-accent"
                    >
                      {rasterSources.map((source) => (
                        <option key={source.id} value={source.id}>{source.label}</option>
                      ))}
                    </select>
                  </label>
                  <div className="grid gap-1">
                    <span className="text-style-meta">Mode</span>
                    <SegmentedControl
                      label="Comparison style"
                      value={activeComparison.mode}
                      onChange={(mode) => onSelectionChange({ ...selection, comparison: { ...activeComparison, mode } })}
                      options={[
                        { value: 'swipe', label: 'Split' },
                        { value: 'crossfade', label: 'Crossfade' },
                      ]}
                    />
                  </div>
                </div>
                {comparisonSource ? (
                  <SourceDateControl
                    source={comparisonSource}
                    value={selection.sourceDates[comparisonSource.id] ?? comparisonSource.temporal.defaultDate ?? ''}
                    onChange={(date) => onSelectionChange({ ...selection, sourceDates: { ...selection.sourceDates, [comparisonSource.id]: date } })}
                  />
                ) : null}
                <div className="grid gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-style-meta text-study-text">
                      {activeComparison.mode === 'swipe' ? 'Split position' : 'Crossfade blend'}
                    </span>
                    {Math.abs(activeComparison.position - 0.5) > 0.01 ? (
                      <button
                        type="button"
                        onClick={() => onSelectionChange({ ...selection, comparison: { ...activeComparison, position: 0.5 } })}
                        className="rounded-sm text-style-meta text-study-accent-text underline underline-offset-2 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
                      >
                        Center at 50%
                      </button>
                    ) : null}
                  </div>
                  <Slider
                    label={activeComparison.mode === 'swipe' ? 'Split position' : 'Crossfade blend'}
                    value={activeComparison.position}
                    onChange={(value) => onSelectionChange({ ...selection, comparison: { ...activeComparison, position: value } })}
                  />
                </div>
                {comparisonSource ? (
                  <>
                    <SourceLinks source={comparisonSource} />
                    <SourceProblem message={sourceProblems[comparisonSource.id]} onDismiss={() => onDismissSourceProblem(comparisonSource.id)} />
                  </>
                ) : null}
              </div>
            )
          })()}
        </div>
      )}
    </fieldset>
  )
}

export interface SavedOfflineAreasSectionProperties {
  packs: readonly BackgroundMapPack[]
  packBusy: boolean
  packProblem: string | null
  onPackAction: (pack: BackgroundMapPack, action: 'pause' | 'resume' | 'remove') => void
}

// Tab 4 (Sources & offline): saved offline background tile areas with pause/resume/inline remove.
export function SavedOfflineAreasSection({
  onPackAction,
  packBusy,
  packProblem,
  packs,
}: SavedOfflineAreasSectionProperties) {
  const [confirmingRemoveId, setConfirmingRemoveId] = useState<string | null>(null)

  return (
    <section aria-labelledby="saved-map-areas" className="grid gap-2">
      <h4 id="saved-map-areas" className="text-style-label">Saved offline areas</h4>
      <p className="text-style-meta text-pretty">Viewed tiles are cached automatically. Saved areas finish every tile in the visible region and resume after a restart.</p>
      {packProblem ? <p role="alert" className="text-style-meta text-study-danger-text">{packProblem}</p> : null}
      {packs.length === 0 ? (
        <p className="rounded-lg bg-study-surface px-3 py-2.5 text-style-meta inset-ring inset-ring-study-ink/8">
          No complete areas saved yet. Choose a satellite or climate layer in Base &amp; relief and press Save visible area.
        </p>
      ) : (
        <ul className="grid gap-2">
          {packs.map((pack) => {
            const percent = pack.totalTiles > 0 ? Math.round(pack.completedTiles / pack.totalTiles * 100) : 0
            return (
              <li key={pack.id} className="grid gap-1.5 rounded-lg bg-study-surface p-2.5 inset-ring inset-ring-study-ink/8">
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block truncate text-style-body font-medium text-study-ink">{pack.label}</span>
                    <span className="block text-style-meta tabular-nums">
                      {pack.status === 'ready'
                        ? `${pack.totalTiles.toLocaleString('en-US')} tiles ready offline`
                        : `${percent}% ${pack.status}`}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-wrap justify-end gap-1">
                    {pack.status === 'downloading' || pack.status === 'queued' ? (
                      <Button size="compact" tone="ghost" disabled={packBusy} onClick={() => onPackAction(pack, 'pause')}>Pause</Button>
                    ) : null}
                    {pack.status === 'paused' || pack.status === 'error' ? (
                      <Button size="compact" tone="secondary" disabled={packBusy} onClick={() => onPackAction(pack, 'resume')}>Resume</Button>
                    ) : null}
                    {confirmingRemoveId !== pack.id ? (
                      <Button size="compact" tone="ghost" disabled={packBusy} onClick={() => setConfirmingRemoveId(pack.id)}>Remove</Button>
                    ) : null}
                  </span>
                </div>
                {confirmingRemoveId === pack.id ? (
                  <fieldset aria-label={`Remove ${pack.label}`} className="mt-1 grid gap-2 rounded-lg bg-study-warning/10 p-2.5 inset-ring inset-ring-study-warning/20">
                    <p className="text-style-meta text-pretty text-study-ink">
                      Remove &ldquo;{pack.label}&rdquo;? Cached tiles in this area will also be cleared unless another saved area uses them.
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="compact"
                        tone="primary"
                        disabled={packBusy}
                        onClick={() => {
                          setConfirmingRemoveId(null)
                          onPackAction(pack, 'remove')
                        }}
                      >
                        Remove area
                      </Button>
                      <Button size="compact" tone="secondary" disabled={packBusy} onClick={() => setConfirmingRemoveId(null)}>
                        Cancel
                      </Button>
                    </div>
                  </fieldset>
                ) : null}
                {pack.status !== 'ready' ? (
                  <progress value={pack.completedTiles} max={pack.totalTiles || 1} className="h-1.5 w-full accent-study-accent" aria-label={`${pack.label} download progress`} />
                ) : null}
                {pack.failure ? <span className="text-style-meta text-study-danger-text">{pack.failure.message}</span> : null}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

// Standalone composition preserved for any consumer that mounts all background controls together.
export function WorldBackgroundControls(properties: WorldBackgroundControlsProperties) {
  return (
    <div className="grid gap-5">
      <FoundationAndReliefSection
        sources={properties.sources}
        selection={properties.selection}
        layerOpacity={properties.layerOpacity}
        loading={properties.loading}
        problem={properties.problem}
        packBusy={properties.packBusy}
        sourceProblems={properties.sourceProblems}
        onSelectionChange={properties.onSelectionChange}
        onDismissSourceProblem={properties.onDismissSourceProblem}
        onLayerOpacityChange={properties.onLayerOpacityChange}
        onSaveArea={properties.onSaveArea}
        onRetry={properties.onRetry}
        onOpenLibrary={properties.onOpenLibrary}
      />
      <div className="border-t panel-divider pt-4">
        <MapCompareSection
          sources={properties.sources}
          selection={properties.selection}
          sourceProblems={properties.sourceProblems}
          onSelectionChange={properties.onSelectionChange}
          onDismissSourceProblem={properties.onDismissSourceProblem}
        />
      </div>
      <div className="border-t panel-divider pt-4">
        <SavedOfflineAreasSection
          packs={properties.packs}
          packBusy={properties.packBusy}
          packProblem={properties.packProblem}
          onPackAction={properties.onPackAction}
        />
      </div>
    </div>
  )
}

function SourceProblem({ message, onDismiss }: { message?: string; onDismiss: () => void }) {
  if (!message) return null
  return (
    <output className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-study-warning/10 px-3 py-2 text-style-meta text-study-warning-text inset-ring inset-ring-study-warning/20">
      <span className="min-w-0 flex-1 text-pretty">{message}</span>
      <Button size="compact" tone="ghost" onClick={onDismiss}>Dismiss</Button>
    </output>
  )
}

function FoundationCard({ badge, checked, detail, icon, label, onChange, spanWide = false }: {
  badge: string
  checked: boolean
  detail: string
  icon: 'map' | 'satellite'
  label: string
  onChange: () => void
  spanWide?: boolean
}) {
  return (
    <label
      className={mergeClassNames(
        'flex cursor-pointer items-start gap-2.5 rounded-lg p-3 transition-colors duration-150 motion-reduce:transition-none has-focus-visible:outline-2 has-focus-visible:outline-study-accent',
        spanWide && '@[28rem]:col-span-2',
        checked
          ? 'bg-study-accent-soft/75 inset-ring inset-ring-study-accent/35 shadow-[0_1px_2px_rgb(42_33_24/.08)]'
          : 'bg-study-surface inset-ring inset-ring-study-ink/10 hover:bg-study-elevated/60',
      )}
    >
      <input
        type="radio"
        name="world-foundation"
        checked={checked}
        onChange={onChange}
        className="mt-0.5 size-4 shrink-0 accent-study-accent focus:outline-none"
      />
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex flex-wrap items-start justify-between gap-1.5">
          <span className="inline-flex min-w-0 items-start gap-1.5 text-style-body font-medium text-study-ink">
            <CategoryIcon name={icon} className="mt-0.5 size-4 shrink-0 text-study-muted" />
            <span className="text-pretty">{label}</span>
          </span>
          <Chip active={checked}>{badge}</Chip>
        </span>
        <span className="text-style-meta text-pretty">{detail}</span>
      </span>
    </label>
  )
}

function ExaggerationRange({ label, onChange, value }: { label: string; onChange: (value: number) => void; value: number }) {
  const safe = Math.min(2, Math.max(0, Number.isFinite(value) ? value : 1))
  const percent = Math.round((safe / 2) * 100)
  return (
    <label className="grid gap-1">
      <span className="flex items-center justify-between gap-2 text-style-meta text-study-text">
        <span>{label}</span>
        <output className="tabular-nums text-study-text">{safe.toFixed(1)}×</output>
      </span>
      <input
        type="range"
        min={0}
        max={100}
        value={percent}
        aria-label={label}
        aria-valuetext={`${safe.toFixed(1)} times`}
        onChange={(event) => onChange((Number(event.target.value) / 100) * 2)}
        className="h-5 w-full cursor-pointer appearance-auto accent-study-accent"
        style={{
          background: `linear-gradient(to right, var(--color-study-accent) ${percent}%, color-mix(in srgb, var(--color-study-ink) 12%, transparent) ${percent}%)`,
          borderRadius: '9999px',
          height: '4px',
          alignSelf: 'center',
        }}
      />
    </label>
  )
}

function SourceDateControl({ onChange, source, value }: { onChange: (date: string) => void; source: BackgroundMapSource; value: string }) {
  const { cadence, defaultDate, endDate, startDate } = source.temporal
  if (!defaultDate || !startDate || !endDate || startDate === endDate) return null
  const boundedValue = /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= startDate && value <= endDate ? value : defaultDate
  const inputClassName = 'min-h-9 rounded-lg bg-study-surface px-2.5 text-style-body text-study-ink inset-ring inset-ring-study-ink/15 focus-visible:outline-2 focus-visible:outline-study-accent'
  if (cadence === 'annual') {
    const startYear = Number(startDate.slice(0, 4))
    const endYear = Number(endDate.slice(0, 4))
    const selectedYear = boundedValue.slice(0, 4)
    return (
      <label className="grid gap-1 text-style-meta">
        Source year
        <select value={selectedYear} onChange={(event) => onChange(`${event.target.value}-01-01`)} className={inputClassName}>
          {Array.from({ length: endYear - startYear + 1 }, (_, index) => endYear - index).map((year) => <option key={year} value={year}>{year}</option>)}
        </select>
      </label>
    )
  }
  if (cadence === 'monthly') {
    return (
      <label className="grid gap-1 text-style-meta">
        Source month
        <input type="month" min={startDate.slice(0, 7)} max={endDate.slice(0, 7)} value={boundedValue.slice(0, 7)} onChange={(event) => { if (event.target.value) onChange(`${event.target.value}-01`) }} className={inputClassName} />
      </label>
    )
  }
  if (cadence === 'daily') {
    return (
      <label className="grid gap-1 text-style-meta">
        Source date
        <input type="date" min={startDate} max={endDate} value={boundedValue} onChange={(event) => { if (event.target.value) onChange(event.target.value) }} className={inputClassName} />
      </label>
    )
  }
  return null
}

function offlineLabel(source: BackgroundMapSource): string {
  if (source.cachedTiles > 0) return `${source.cachedTiles.toLocaleString('en-US')} tiles cached`
  return 'Uses internet until cached'
}

export function SourceLinks({ source }: { source: BackgroundMapSource }) {
  const className = 'rounded-sm text-style-meta text-study-accent-text underline decoration-study-accent/40 underline-offset-2 hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent'
  return (
    <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
      {source.legendUrl ? (
        <SourcePreviewLink
          href={source.legendUrl}
          title={`${source.label} — Color key`}
          description={source.attribution}
          className={className}
        >
          Color key
        </SourcePreviewLink>
      ) : null}
      <SourcePreviewLink
        href={source.sourceUrl}
        title={source.label}
        description={source.attribution}
        className={className}
      >
        About source
      </SourcePreviewLink>
      <SourcePreviewLink
        href={source.licenseUrl}
        title={`${source.label} — ${source.licenseId}`}
        description={source.attribution}
        className={className}
      >
        License &amp; credits
      </SourcePreviewLink>
    </span>
  )
}
