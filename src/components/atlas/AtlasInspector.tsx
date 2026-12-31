import { BookOpenIcon } from '@heroicons/react/16/solid'
import type { ReactNode } from 'react'

import type { Provenance } from '../../domain/atlas'
import { createClaim, type AtlasPlace } from '../../resources/atlas-api'
import { SourcePreviewLink } from '../knowledge/SourcePreviewLink'
import { useShell } from '../layout/shell-context'
import { AddToNoteButton } from '../notes/AddToNoteButton'
import { passageItem } from '../notes/capture'
import { describeGeometry } from '../objects/EntitySourcesDetails'
import {
  DetailGroup,
  DetailRows,
  ObjectActionButton,
  ObjectActions,
  ObjectCard,
  ObjectCardHead,
  ObjectMetaLine,
  ObjectRowButton,
  ObjectSection,
  ObjectSections,
  ObjectTitle,
  SourceRow,
  SourcesAndDetails,
} from '../objects/ObjectCard'
import { SourcesDiffer, type DifferingReading } from '../objects/SourcesDiffer'
import { confidenceStyle } from './confidence'
import type { OhmFeature } from './mvt'
import { ohmCategory, ohmFeatureDates, ohmFeatureName } from './ohm-style'
import { displayPlaceName } from './place-display'

// The atlas card for two things that have no fuller page of their own: a place from the
// reader's books that is not a person-or-place entry (the atlas shows every person-or-place
// entry with EntityObjectPanel instead), and a feature of the live historical detail layer.
// Both follow the one object anatomy: name, one meta line, at most three actions, sections
// only when they have content, and "Sources & details" collapsed and last.

const PASSAGES_SHOWN = 30

export function AtlasPlaceCard({ className, place }: { className?: string; place: AtlasPlace }) {
  const shell = useShell()
  const name = displayPlaceName(place.label)
  const passages = place.corpusRefs
  const first = passages[0] ?? null
  const readPassage = (index: number) => {
    const reference = passages[index]
    if (reference) shell.openObject({ kind: 'passage', corpusId: reference.corpusId, start: reference.start, end: reference.end })
  }
  const metaParts = [
    'Place',
    passages.length === 1 ? '1 passage' : `${passages.length.toLocaleString('en-US')} passages`,
    place.temporalExtent?.label ?? null,
  ].filter((part): part is string => Boolean(part))
  const location = place.geometry
  const sources: readonly { source: Provenance; note?: string }[] = [
    ...place.provenance.map((source) => ({ source })),
    ...(location ? [{ source: location.source, note: 'Where it is placed' }] : []),
  ]

  return (
    <ObjectCard variant="compact" label={name} className={className}>
      <ObjectCardHead>
        <ObjectTitle name={name}>
          <ObjectMetaLine parts={metaParts} />
        </ObjectTitle>
        <ObjectActions overflowLabel={`More for ${name}`}>
          <ObjectActionButton
            primary
            icon={BookOpenIcon}
            label="Read passages"
            accessibleLabel={`Read the passages that name ${name}`}
            disabled={!first}
            disabledReason="Not mentioned in any installed book."
            onSelect={() => readPassage(0)}
          />
          <AddToNoteButton
            heading={name}
            disabled={passages.length === 0}
            items={passages.slice(0, 200).map((reference) => passageItem({
              corpusId: reference.corpusId,
              start: reference.start,
              end: reference.end,
              label: reference.displayAddress || reference.start,
            }))}
          />
        </ObjectActions>
      </ObjectCardHead>
      <ObjectSections>
        {passages.length > 0 ? (
          <ObjectSection heading="Appears in" count={passages.length} collapsible defaultOpen storageKey="atlas-place-passages">
            <div className="grid gap-0.5">
              {passages.slice(0, PASSAGES_SHOWN).map((reference, index) => (
                <ObjectRowButton key={`${reference.corpusId}:${reference.start}:${index}`} icon={BookOpenIcon} onSelect={() => readPassage(index)}>
                  {reference.displayAddress || reference.start}
                </ObjectRowButton>
              ))}
              {passages.length > PASSAGES_SHOWN ? (
                <p className="px-2 pt-1 text-style-meta">
                  The first {PASSAGES_SHOWN} of {passages.length.toLocaleString('en-US')} passages.
                </p>
              ) : null}
            </div>
          </ObjectSection>
        ) : null}
        <SourcesAndDetails>
          <DetailGroup heading="Location">
            {location ? (
              <DetailRows rows={[
                { label: 'Coordinates', value: formatCoordinate(location.coordinates) },
                { label: 'Confidence', value: confidenceStyle(location.confidence).label },
                ...(location.precision ? [{ label: 'Precision', value: location.precision }] : []),
              ]} />
            ) : (
              <p className="text-style-body text-pretty text-study-warning-text">
                Not placed on the map{place.unavailableReason ? `: ${place.unavailableReason}` : '.'}
              </p>
            )}
          </DetailGroup>
          {place.alternatives.length > 0 ? (
            <SourcesDiffer
              targetId={place.id}
              defaultReading={{ label: name, detail: identificationDetail(place) }}
              readings={place.alternatives.map((alternative, index): DifferingReading => ({
                key: alternative.id || `${place.id}-${index}`,
                label: displayPlaceName(alternative.label),
                detail: identificationDetail(alternative),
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
          ) : null}
          {sources.length > 0 ? (
            <DetailGroup heading="Sources">
              <div className="grid gap-2">
                {sources.map((entry, index) => <SourceRow key={`${entry.source.id}-${index}`} source={entry.source} note={entry.note} />)}
              </div>
            </DetailGroup>
          ) : null}
        </SourcesAndDetails>
      </ObjectSections>
    </ObjectCard>
  )
}

// Properties worth showing for a feature of the live layer: the identity and record fields,
// never the localized name_* variants the tiles also carry.
const LIVE_DETAIL_KEYS: readonly { key: string; label: string }[] = [
  { key: 'type', label: 'Type' },
  { key: 'admin_level', label: 'Administrative level' },
  { key: 'border_type', label: 'Border type' },
  { key: 'maritime', label: 'Maritime' },
  { key: 'disputed', label: 'Disputed' },
  { key: 'disputed_by', label: 'Disputed by' },
  { key: 'start_date', label: 'Start date' },
  { key: 'end_date', label: 'End date' },
  { key: 'indefinite', label: 'Open-ended' },
  { key: 'osm_id', label: 'Map record id' },
]

export function LiveFeatureCard({ attribution, className, feature }: { attribution: string | null; className?: string; feature: OhmFeature }) {
  const category = ohmCategory(feature.layer)
  const name = ohmFeatureName(feature.properties) ?? category.label
  const dates = ohmFeatureDates(feature.properties)
  const details = LIVE_DETAIL_KEYS
    .map(({ key, label }) => ({ label, value: feature.properties[key] }))
    .filter((entry) => entry.value !== undefined && entry.value !== '')
    .map((entry) => ({ label: entry.label, value: String(entry.value) }))
  return (
    <ObjectCard variant="compact" label={name} className={className}>
      <ObjectCardHead>
        <ObjectTitle name={name}>
          <ObjectMetaLine parts={[category.label, dates ?? 'No dates recorded']} />
        </ObjectTitle>
      </ObjectCardHead>
      <ObjectSections>
        <SourcesAndDetails>
          {details.length > 0 ? (
            <DetailGroup heading="Record">
              <DetailRows rows={details} />
            </DetailGroup>
          ) : null}
          <DetailGroup heading="Source">
            <p className="text-style-body text-pretty text-study-text">
              Live historical detail from OpenHistoricalMap. {attribution ?? 'Attribution loads when online.'}
            </p>
          </DetailGroup>
        </SourcesAndDetails>
      </ObjectSections>
    </ObjectCard>
  )
}

// The note a choice of another identification is saved with: word for word the one the
// person-and-place card uses, so a choice made on either is the same choice.
function placeChoiceNote(alternative: AtlasPlace): string {
  return `Preferred the installed alternative identification "${alternative.label}"${alternative.pleiadesUri ? ` (${alternative.pleiadesUri})` : ''}.`
}

// Where one identification puts the place and how sure it is, with its gazetteer entry.
function identificationDetail(place: AtlasPlace): ReactNode {
  const where = place.geometry
    ? `${describeGeometry(place.geometry)} · ${confidenceStyle(place.geometry.confidence).label}`
    : `Not on the map${place.unavailableReason ? `: ${place.unavailableReason}` : ''}`
  if (!place.pleiadesUri) return where
  return (
    <>
      {where} ·{' '}
      <SourcePreviewLink
        href={place.pleiadesUri}
        title={displayPlaceName(place.label)}
        className="rounded-sm text-study-accent-text underline decoration-study-accent/40 underline-offset-2 hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
      >
        Pleiades
      </SourcePreviewLink>
    </>
  )
}

function formatCoordinate(coordinates: unknown): string {
  if (!Array.isArray(coordinates) || typeof coordinates[0] !== 'number' || typeof coordinates[1] !== 'number') return 'Not recorded'
  const [lon, lat] = coordinates
  return `${lat.toFixed(2)}°${lat >= 0 ? 'N' : 'S'}, ${lon.toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`
}
