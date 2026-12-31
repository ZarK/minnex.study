import type { Geometry, Provenance } from '../../domain/atlas'
import { categoryChipLabel } from '../../domain/category-icons'
import type { GraphNode } from '../../domain/graph'
import { createClaim, type AtlasPlace } from '../../resources/atlas-api'
import { createGraphClaim } from '../../resources/graph-api'
import { confidenceStyle } from '../atlas/confidence'
import { displayPlaceName } from '../atlas/place-display'
import { graphConfidenceLabel, hasRenderableArtwork } from '../graph/relationship-style'
import { formatSiteLabel, SourcePreviewLink } from '../knowledge/SourcePreviewLink'
import { DetailGroup, DetailRows, SourceRow, SourcesAndDetails, type DetailRow } from './ObjectCard'
import { SourcesDiffer, type DifferingReading } from './SourcesDiffer'
import type { EntityPlacesState } from './use-entity-object'

const linkClasses = 'rounded-sm text-study-accent-text underline decoration-study-accent/40 underline-offset-2 hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent'

function uniqueSources(sources: readonly Provenance[]): Provenance[] {
  const seen = new Set<string>()
  return sources.filter((source) => {
    const key = source.id || source.label
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function isLonLat(value: unknown): value is readonly [number, number] {
  return Array.isArray(value) && typeof value[0] === 'number' && typeof value[1] === 'number'
}

function formatLonLat([lon, lat]: readonly [number, number]): string {
  return `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`
}

// Coordinates in words: a point, a point with how far around it, or the kind of shape.
export function describeGeometry(geometry: Geometry): string {
  if (isLonLat(geometry.coordinates)) {
    const point = formatLonLat(geometry.coordinates)
    if (geometry.kind === 'approximate' && typeof geometry.radiusMetres === 'number' && geometry.radiusMetres > 0) {
      return `Within about ${Math.max(1, Math.round(geometry.radiusMetres / 1000)).toLocaleString('en-US')} km of ${point}`
    }
    return point
  }
  if (geometry.kind === 'path') return 'A route on the map'
  if (geometry.kind === 'alternative') return 'Several possible spots'
  return 'An area on the map'
}

// The note a choice of another identification is saved with. Kept word for word from the
// atlas, so a choice made there and one made here are the same choice.
function placeChoiceNote(alternative: AtlasPlace): string {
  return `Preferred the installed alternative identification "${alternative.label}"${alternative.pleiadesUri ? ` (${alternative.pleiadesUri})` : ''}.`
}

function personChoiceNote(alternative: GraphNode): string {
  return `Preferred the installed alternative "${alternative.label}".`
}

function authorityLinkInfo(authorityId: string): { label: string; display: string; url: string | null } {
  const wiki = /^wikidata:(Q\d+)$/i.exec(authorityId)
  if (wiki) {
    const qid = wiki[1].toUpperCase()
    return { label: 'Wikidata', display: qid, url: `https://www.wikidata.org/wiki/${qid}` }
  }
  const pleiades = /^pleiades:(\d+)$/i.exec(authorityId)
  if (pleiades) {
    return { label: 'Pleiades', display: pleiades[1], url: `https://pleiades.stoa.org/places/${pleiades[1]}` }
  }
  if (/^world:[a-z0-9][a-z0-9._-]*:/u.test(authorityId)) {
    return { label: 'World record', display: authorityId, url: null }
  }
  return { label: 'Also recorded as', display: authorityId, url: null }
}

export interface EntitySourcesDetailsProperties {
  name: string
  node: GraphNode
  places: EntityPlacesState
}

// Sources & details for a person, group, or place from the books: where it comes from (source
// titles verbatim, rights), the summary's nature, name forms and record ids, the era's
// meaning, where a place is and how sure that is, and where sources differ.
export function EntitySourcesDetails({ name, node, places }: EntitySourcesDetailsProperties) {
  const sources = uniqueSources([
    ...node.provenance,
    ...places.places.flatMap((place) => place.provenance),
  ])
  const aliases = [...new Set(node.aliases ?? [])].filter((alias) => alias !== node.label)
  const authorityLinks = (node.authorityIds ?? []).map((id) => ({ id, ...authorityLinkInfo(id) }))
  const customReferenceSources = sources.filter((source): source is Provenance & { url: string } => source.kind === 'reference' && typeof source.url === 'string' && source.url.length > 0)

  const nameRows: DetailRow[] = [
    { label: 'Name', value: node.label },
    ...(aliases.length > 0 ? [{ label: 'Other forms', value: aliases.join(', ') }] : []),
    ...(node.corpusCategory ? [{ label: 'Listed as', value: categoryChipLabel(node.corpusCategory) }] : []),
    { label: 'Record', value: <span className="font-mono text-xs break-all">{node.id}</span> },
    ...authorityLinks.map(({ id, label, display, url }) => ({
      label,
      value: url
        ? <SourcePreviewLink href={url} title={name} className={linkClasses}>{display}</SourcePreviewLink>
        : <span className="font-mono text-xs break-all">{id}</span>,
    })),
    ...customReferenceSources.map((source) => ({
      label: 'Reference',
      value: (
        <SourcePreviewLink href={source.url} title={name} className={linkClasses}>
          {source.label && source.label !== source.url ? source.label : formatSiteLabel(source.url)}
        </SourcePreviewLink>
      ),
    })),
  ]

  const personReadings: DifferingReading[] = node.alternatives.map((alternative) => ({
    key: alternative.id,
    label: alternative.kind === 'place' ? displayPlaceName(alternative.label) : alternative.label,
    detail: alternative.provenance[0]?.label,
    choiceNote: personChoiceNote(alternative),
    record: () => createGraphClaim({
      targetKind: 'node',
      targetId: node.id,
      sourceNote: personChoiceNote(alternative),
      status: 'asserted',
      value: alternative.label,
      ...(alternative.temporalExtent?.confidence ? { confidence: alternative.temporalExtent.confidence } : {}),
    }),
  }))

  return (
    <SourcesAndDetails>
      <DetailGroup heading="Where this comes from">
        {sources.length > 0 ? (
          <div className="grid min-w-0 gap-3">
            {sources.map((source) => <SourceRow key={source.id || source.label} source={source} />)}
          </div>
        ) : (
          <p className="text-style-body text-pretty text-study-faint">Nothing is recorded about where this comes from.</p>
        )}
        {node.summary && node.generatedBy === 'machine' ? (
          <p className="text-style-body text-pretty text-study-muted">
            The summary is machine-generated text that comes with this source. Read it as a guide; the passages are the record.
          </p>
        ) : null}
        {hasRenderableArtwork(node.visualIdentity) && node.visualIdentity ? (
          <p className="text-style-body text-pretty text-study-muted">
            Picture{node.visualIdentity.attribution ? `: ${node.visualIdentity.attribution}` : ''}
            {node.visualIdentity.rights ? ` · Rights: ${node.visualIdentity.rights}` : ''}
          </p>
        ) : null}
      </DetailGroup>

      {node.era || node.temporalExtent ? (
        <DetailGroup heading="When">
          <DetailRows rows={[
            ...(node.era ? [{ label: 'Era', value: `${node.era.label} · ${node.era.timeLabel}` }] : []),
            ...(node.temporalExtent ? [{ label: 'Dates', value: `${node.temporalExtent.label} · ${graphConfidenceLabel(node.temporalExtent.confidence)}` }] : []),
          ]} />
          {node.era ? (
            <p className="text-style-body text-pretty text-study-muted">
              The source places {name} in this era. The years are the usual span given for it, not a recorded date.
            </p>
          ) : null}
        </DetailGroup>
      ) : null}

      {node.kind === 'place' ? <PlaceLocations places={places} /> : null}

      <DetailGroup heading="Names and records">
        <DetailRows rows={nameRows} />
      </DetailGroup>

      {personReadings.length > 0 ? (
        <SourcesDiffer
          targetId={node.id}
          defaultReading={{ label: name, detail: node.provenance[0]?.label }}
          readings={personReadings}
        />
      ) : null}

      {places.places.map((place) => place.alternatives.length > 0 ? (
        <SourcesDiffer
          key={`differ-${place.id}`}
          targetId={place.id}
          defaultReading={{
            label: displayPlaceName(place.label),
            detail: place.pleiadesUri ? (
              <>
                {placeDetail(place)} · <SourcePreviewLink href={place.pleiadesUri} className={linkClasses}>Pleiades</SourcePreviewLink>
              </>
            ) : placeDetail(place),
          }}
          readings={place.alternatives.map((alternative, index): DifferingReading => ({
            key: alternative.id || `${place.id}-${index}`,
            label: displayPlaceName(alternative.label),
            detail: alternative.pleiadesUri ? (
              <>
                {placeDetail(alternative)} · <SourcePreviewLink href={alternative.pleiadesUri} className={linkClasses}>Pleiades</SourcePreviewLink>
              </>
            ) : placeDetail(alternative),
            choiceNote: placeChoiceNote(alternative),
            record: () => createClaim({
              targetKind: 'place',
              targetId: place.id,
              sourceNote: placeChoiceNote(alternative),
              status: 'asserted',
              ...(alternative.geometry ? { geometry: alternative.geometry } : {}),
            }),
          }))}
        />
      ) : null)}
    </SourcesAndDetails>
  )
}

function placeDetail(place: AtlasPlace): string {
  if (!place.geometry) return place.unavailableReason ? `Not on the map: ${place.unavailableReason}` : 'Not on the map'
  return `${describeGeometry(place.geometry)} · ${confidenceStyle(place.geometry.confidence).label}`
}

// Where a place is: each of its map records with coordinates, how sure they are, where the
// coordinates come from, and a link to its gazetteer entry.
function PlaceLocations({ places }: { places: EntityPlacesState }) {
  if (places.loading) {
    return (
      <DetailGroup heading="Where it is">
        <div role="status" aria-label="Loading" className="h-5 w-2/3 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />
      </DetailGroup>
    )
  }
  if (places.failed) {
    return (
      <DetailGroup heading="Where it is">
        <p className="text-style-body text-pretty text-study-muted">Where this place is could not be read just now.</p>
      </DetailGroup>
    )
  }
  if (places.places.length === 0) {
    return (
      <DetailGroup heading="Where it is">
        <p className="text-style-body text-pretty text-study-muted">This place is not on the map.</p>
      </DetailGroup>
    )
  }
  return (
    <DetailGroup heading="Where it is">
      <div className="grid min-w-0 gap-4">
        {places.places.map((place) => {
          const rows: DetailRow[] = place.geometry
            ? [
                { label: 'Coordinates', value: <span className="tabular-nums">{describeGeometry(place.geometry)}</span> },
                { label: 'How sure', value: confidenceStyle(place.geometry.confidence).label },
                ...(place.geometry.precision ? [{ label: 'Precision', value: place.geometry.precision }] : []),
                {
                  label: 'From',
                  value: `${place.geometry.source.label}${place.geometry.source.rights ? ` · Rights: ${place.geometry.source.rights}` : ''}`,
                },
              ]
            : [{ label: 'Not on the map', value: place.unavailableReason ?? 'No location is known.' }]
          if (place.temporalExtent) rows.push({ label: 'When', value: place.temporalExtent.label })
          if (place.pleiadesUri) {
            rows.push({ label: 'Gazetteer', value: <SourcePreviewLink href={place.pleiadesUri} className={linkClasses}>Pleiades</SourcePreviewLink> })
          }
          return (
            <div key={place.id} className="grid min-w-0 gap-1.5">
              {places.places.length > 1 ? <p className="text-style-body font-medium text-study-ink">{displayPlaceName(place.label)}</p> : null}
              <DetailRows rows={rows} />
            </div>
          )
        })}
      </div>
    </DetailGroup>
  )
}
