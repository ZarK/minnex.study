import { ArrowsPointingInIcon, ArrowTopRightOnSquareIcon, BookOpenIcon, BuildingLibraryIcon, DocumentTextIcon, GlobeAltIcon } from '@heroicons/react/16/solid'
import { useId, useMemo, useState, type ReactElement, type ReactNode } from 'react'

import { categoryChipLabel, NODE_KIND_ICONS } from '../../domain/category-icons'
import type { GraphNode } from '../../domain/graph'
import { useReferenceAnchors } from '../../resources/anchors-api'
import { displayPlaceName } from '../atlas/place-display'
import { hasRenderableArtwork, nodeInitials } from '../graph/relationship-style'
import { formatSiteLabel, SourcePreviewLink } from '../knowledge/SourcePreviewLink'
import { useShell } from '../layout/shell-context'
import { AddToNoteButton } from '../notes/AddToNoteButton'
import { entityItem } from '../notes/capture'
import { Button, Disclosure, Medallion } from '../primitives'
import { copyAppLink } from './copy-link'
import { APPEARS_IN_CAP, EntityAppearances, type EntityTopPlace } from './EntityAppearances'
import { EntityFamily } from './EntityFamily'
import { EntityConnections } from './EntityConnections'
import { EntitySourcesDetails } from './EntitySourcesDetails'
import {
  ObjectActionButton,
  ObjectActions,
  ObjectBadge,
  ObjectCard,
  ObjectCardHead,
  ObjectCardProblem,
  ObjectCardSkeleton,
  ObjectMetaLine,
  ObjectMetaLink,
  ObjectRowButton,
  ObjectSection,
  ObjectSections,
  ObjectSubheading,
  ObjectSummary,
  ObjectTitle,
  type ObjectCardVariant,
  type ObjectMenuItem,
} from './ObjectCard'
import {
  closestRelations,
  connectionCount,
  countLabel,
  entityKeyFacts,
  entityMetaParts,
  entityNameFromId,
  eraIsDebated,
  familyInWords,
  genderOf,
  OBJECT_KIND_LABELS,
  oftenMentionedWith,
  orderPassages,
  passagesOfRecord,
  relationsOf,
  visibleEntitySections,
  yourNotesLabel,
} from './object-card-model'
import { useBookLabel, useEntityCrossBook, useEntityNotes, useEntityObject, useEntityPlaces, type EntityObjectData } from './use-entity-object'

export interface EntityObjectPanelProperties {
  className?: string
  entityId: string
  // In the connections view: re-centres the view on this person ("Center on Sarah"). The card
  // then leads with that and Open page.
  onCenter?: () => void
  // "See all 51 connections": the full connections view for this person or place.
  onOpenConnections?: () => void
  // Opens a person or place named inside the card (a relative, a name often mentioned with
  // this one). Defaults to that person's or place's own page; a panel that shows the card in
  // place (Reading's side panel) passes its own.
  onOpenEntity?: (entityId: string) => void
  // False where the host shows the person's line and family itself (Lineage's own panel).
  lineage?: boolean
  // The person whose tree the host is showing: that card does not offer to open it again.
  treeShown?: string
  // What the card shows when no book on this device has the record (a map place's own card).
  missingFallback?: ReactNode
  variant: ObjectCardVariant
}

// Any person, group, or place from the books, in the one object anatomy: name, one meta line,
// a short summary, Read passages · Show on map · Add to note, then Key facts, Appears in,
// Connections, Your notes, and Sources & details. `compact` fits the right panel and the
// atlas card; `page` is the person's or place's own page.
export function EntityObjectPanel(properties: EntityObjectPanelProperties) {
  // Try again starts the whole card over; a new entity does too, so nothing (a filter, an
  // open section) carries over from the previous one.
  const [attempt, setAttempt] = useState(0)
  return (
    <EntityObjectContent
      key={`${properties.entityId}|${attempt}`}
      {...properties}
      onRetry={() => setAttempt((value) => value + 1)}
    />
  )
}

function EntityObjectContent({ className, entityId, lineage, treeShown, missingFallback, onCenter, onOpenConnections, onOpenEntity, onRetry, variant }: EntityObjectPanelProperties & { onRetry: () => void }) {
  const state = useEntityObject(entityId)

  if (state.status === 'loading') return <ObjectCardSkeleton variant={variant} label="Loading this person or place" />
  if (state.status === 'missing') {
    if (missingFallback) return <>{missingFallback}</>
    return <ObjectCardProblem variant={variant} message="This person or place is not in the books on this device." />
  }
  if (state.status === 'error') {
    return <ObjectCardProblem variant={variant} message="This person or place could not be loaded just now." onRetry={onRetry} />
  }
  return (
    <EntityObjectView
      className={className}
      data={state.data}
      entityId={state.data.node.id}
      onCenter={onCenter}
      onOpenConnections={onOpenConnections}
      onOpenEntity={onOpenEntity}
      lineage={lineage}
      treeShown={treeShown}
      variant={variant}
    />
  )
}

function labelOf(node: Pick<GraphNode, 'kind' | 'label'>): string {
  return node.kind === 'place' ? displayPlaceName(node.label) : node.label
}

function sameDisplayLabel(left: string, right: string): boolean {
  const normalize = (value: string) => value.trim().replace(/[’‘`]/g, "'").toLowerCase()
  return normalize(left) === normalize(right)
}

// The card for a record already loaded with useEntityObject. EntityObjectPanel loads the
// record and shows this; it loads the rest (where a place is, notes, the book's name) itself.
export function EntityObjectView({ className, data, entityId, lineage = true, treeShown, onCenter, onOpenConnections, onOpenEntity, variant }: EntityObjectPanelProperties & { data: EntityObjectData }) {
  const shell = useShell()
  const { node, scope } = data
  const name = labelOf(node)
  const isPlace = node.kind === 'place'
  const places = useEntityPlaces(entityId, isPlace)
  const crossBook = useEntityCrossBook(entityId, node.kind === 'person')
  const notes = useEntityNotes(entityId)
  const bookLabel = useBookLabel(node.workId ?? node.corpusId)
  const notesSectionId = useId()

  // Every passage that names it, in reading order: the list Reading steps through.
  const rows = useMemo(() => orderPassages(passagesOfRecord(node.corpusRefs)), [node.corpusRefs])
  const checkedAddresses = useMemo(() => rows.slice(0, APPEARS_IN_CAP).map((row) => row.address), [rows])
  const { anchors, loading: anchorsLoading } = useReferenceAnchors(node.corpusId, checkedAddresses)

  const nodesById = useMemo(() => new Map(scope.nodes.map((candidate) => [candidate.id, candidate])), [scope.nodes])
  const nameOf = (id: string) => {
    const other = nodesById.get(id)
    return other ? labelOf(other) : entityNameFromId(id)
  }
  const kindOf = (id: string) => nodesById.get(id)?.kind
  const openEntity = onOpenEntity ?? ((id: string) => shell.openObject({ kind: 'entity', entityId: id }))

  const incident = useMemo(() => scope.edges.filter((edge) => edge.from === entityId || edge.to === entityId), [scope.edges, entityId])
  const relations = useMemo(() => relationsOf(incident, entityId, genderOf(node.corpusCategory)), [incident, entityId, node.corpusCategory])
  const closest = closestRelations(relations)
  const mentioned = oftenMentionedWith(incident, entityId)
  const topPlaces = useMemo((): readonly EntityTopPlace[] => {
    if (isPlace) return []
    const counts = new Map<string, number>()
    for (const item of mentioned) {
      if (nodesById.get(item.otherId)?.kind === 'place') {
        counts.set(item.otherId, Math.max(counts.get(item.otherId) ?? 0, item.sharedCount))
      }
    }
    for (const edge of incident) {
      const otherId = edge.from === entityId ? edge.to : edge.from
      if (otherId === entityId || nodesById.get(otherId)?.kind !== 'place') continue
      const weight = Math.max(1, edge.evidence.length)
      counts.set(otherId, Math.max(counts.get(otherId) ?? 0, weight))
    }
    return [...counts.entries()]
      .map(([otherId, count]): EntityTopPlace => ({
        id: otherId,
        name: nameOf(otherId),
        count,
        kind: 'entity-id',
      }))
      .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name))
      .slice(0, 8)
    // nameOf only reads nodesById.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityId, incident, isPlace, mentioned, nodesById])

  const groupLabels = new Map(scope.groups.map((group) => [group.id, group.label]))
  const memberOf = [...new Set(node.groupIds.map((groupId) => groupLabels.get(groupId) ?? nodesById.get(groupId)?.label).filter((label): label is string => Boolean(label)))]
  const typeLabel = node.corpusCategory && genderOf(node.corpusCategory) === null && categoryChipLabel(node.corpusCategory).toLowerCase() !== OBJECT_KIND_LABELS[node.kind].toLowerCase()
    ? categoryChipLabel(node.corpusCategory)
    : null
  const located = places.places.filter((place) => place.geometry)
  const sourcedTime = node.temporalExtent?.axis === 'historical' ? node.temporalExtent.label : located[0]?.temporalExtent?.label ?? null
  const keyFacts = entityKeyFacts({
    kind: node.kind,
    family: familyInWords(relations, nameOf),
    era: node.era,
    timeLabel: sourcedTime,
    memberOf,
    memberCount: scope.groups.find((group) => group.id === entityId)?.memberIds.length,
    typeLabel,
  })

  const sections = visibleEntitySections({
    keyFacts: keyFacts.length,
    passages: rows.length,
    connections: closest.family.length + closest.others.length + mentioned.length,
    notes: notes.notes.length + (notes.failed ? 1 : 0),
  })

  // --- meta line and its exception badges --------------------------------------------------
  const metaParts = entityMetaParts({
    kind: node.kind,
    bookLabel,
    era: node.era,
    timeLabel: sourcedTime,
    passageCount: rows.length,
    firstPassageLabel: rows[0]?.displayAddress,
  })
  const primaryGeometry = located[0]?.geometry ?? null
  const badges = (
    <>
      {eraIsDebated(node.era) || node.temporalExtent?.confidence === 'disputed' ? (
        <ObjectBadge tone="debated" title="The dates for this are debated">Debated</ObjectBadge>
      ) : null}
      {primaryGeometry?.confidence === 'disputed' ? (
        <ObjectBadge tone="debated" title="Where this place was is debated">Debated</ObjectBadge>
      ) : primaryGeometry?.confidence === 'low' ? (
        <ObjectBadge title="The map shows an approximate location">Location approximate</ObjectBadge>
      ) : null}
    </>
  )
  const jumpToNotes = () => {
    const section = document.getElementById(notesSectionId)
    if (!section) return
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    section.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' })
    section.focus({ preventScroll: true })
  }

  // --- actions -----------------------------------------------------------------------------
  // Exactly one primary: the action that takes the reader somewhere new. In Reading that is
  // the map; everywhere else, the passages.
  const mappedCount = checkedAddresses.filter((address) => (anchors.get(address)?.placeCount ?? 0) > 0).length
  const everyPassageChecked = !anchorsLoading && checkedAddresses.length === rows.length && checkedAddresses.every((address) => anchors.has(address))
  const nothingOnMap = located.length === 0 && everyPassageChecked && mappedCount === 0
  const canRead = rows.length > 0
  // A place's card on the atlas already sits at the place.
  const canShowOnMap = (rows.length > 0 || located.length > 0) && !(isPlace && shell.activePlace === 'atlas')
  const mapIsPrimary = shell.activePlace === 'reading' && canShowOnMap && !nothingOnMap

  const readPassages = () => shell.readSource({ kind: 'entity', entityId })
  const showOnMap = () => shell.showOnMap({ kind: 'entity', entityId })
  const openPage = () => shell.openObject({ kind: 'entity', entityId })
  const copyLink = () => { void copyAppLink({ view: 'people', entityId }) }
  const nothingOnMapReason = 'None of these passages has a place on the map.'

  const addToNote = (
    <AddToNoteButton key="add-to-note" items={[entityItem({ entityId, name })]} newNoteTitle={name} size="compact" />
  )
  const readButton = (primary: boolean) => (
    <ObjectActionButton key="read" icon={BookOpenIcon} label="Read passages" primary={primary} onSelect={readPassages} />
  )
  const mapButton = (primary: boolean) => (
    <ObjectActionButton
      key="map"
      icon={GlobeAltIcon}
      label="Show on map"
      primary={primary}
      disabled={nothingOnMap}
      disabledReason={nothingOnMapReason}
      onSelect={showOnMap}
    />
  )

  let visibleActions: ReactElement[]
  let overflow: ObjectMenuItem[]
  if (onCenter) {
    visibleActions = [
      <ObjectActionButton key="center" icon={ArrowsPointingInIcon} label={`Center on ${name}`} primary onSelect={onCenter} />,
      <ObjectActionButton key="page" label="Open page" onSelect={openPage} />,
      ...(canShowOnMap ? [mapButton(false)] : []),
      addToNote,
    ]
    overflow = [
      ...(canRead ? [{ label: 'Read passages', onSelect: readPassages }] : []),
      { label: 'Copy link', onSelect: copyLink },
    ]
  } else {
    visibleActions = [
      ...(canRead ? [readButton(!mapIsPrimary)] : []),
      ...(canShowOnMap ? [mapButton(mapIsPrimary || !canRead)] : []),
      addToNote,
    ]
    overflow = variant === 'compact'
      ? [{ label: 'Open page', onSelect: openPage }, { label: 'Copy link', onSelect: copyLink }]
      : [{ label: 'Copy link', onSelect: copyLink }]
  }

  const medallion = (
    <Medallion badgeIcon={NODE_KIND_ICONS[node.kind]} badgeLabel={OBJECT_KIND_LABELS[node.kind]}>
      {hasRenderableArtwork(node.visualIdentity) ? (
        <img src={node.visualIdentity?.localUri} alt="" className="size-full object-cover" />
      ) : (
        nodeInitials(name)
      )}
    </Medallion>
  )
  const aliases = [...new Set(node.aliases ?? [])].filter((alias) => alias.toLowerCase() !== node.label.toLowerCase() && alias.toLowerCase() !== name.toLowerCase())
  const sourceLabel = node.provenance[0]?.label
  const externalReference = useMemo(
    () => node.provenance.find((source) => source.kind === 'reference' && typeof source.url === 'string' && source.url.startsWith('https://')) ?? null,
    [node.provenance],
  )

  const availableCrossBookList = crossBook.available.length > 0 ? (
    <ul role="list" className="grid min-w-0 gap-0.5">
      {crossBook.available.map((appearance) => {
        const showAlias = !sameDisplayLabel(appearance.label, name)
        return (
          <li key={`${appearance.workId}|${appearance.entityId}`}>
            <ObjectRowButton
              icon={BuildingLibraryIcon}
              onSelect={() => shell.openRoute({ view: 'library', libraryItem: appearance.resourceId })}
              trailing={<span className="shrink-0 text-style-meta">Library</span>}
            >
              <span className="block truncate text-study-muted">{appearance.workTitle}</span>
              {showAlias ? (
                <span className="block truncate text-style-meta">as {appearance.label}</span>
              ) : null}
            </ObjectRowButton>
          </li>
        )
      })}
    </ul>
  ) : null

  return (
    <ObjectCard variant={variant} label={name} className={className}>
      <ObjectCardHead>
        <ObjectTitle name={name} aliases={aliases} medallion={medallion}>
          <ObjectMetaLine parts={metaParts} badges={badges}>
            {notes.notes.length > 0 ? <ObjectMetaLink onSelect={jumpToNotes}>{yourNotesLabel(notes.notes.length)}</ObjectMetaLink> : null}
          </ObjectMetaLine>
        </ObjectTitle>
        {node.summary ? (
          <ObjectSummary
            text={node.summary}
            note={node.generatedBy === 'machine' ? {
              label: 'About this summary',
              content: `Machine-generated text that comes with ${sourceLabel ?? 'the source'}. Read it as a guide; the passages are the record.`,
            } : undefined}
          />
        ) : null}
        <ObjectActions overflowLabel={`More for ${name}`} overflow={overflow}>
          {visibleActions}
        </ObjectActions>
        {externalReference?.url ? (
          <p className="text-style-meta">
            <SourcePreviewLink
              href={externalReference.url}
              title={name}
              description={node.summary || undefined}
              className="inline-flex items-center gap-1 rounded-sm text-study-text underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-study-accent"
            >
              {externalReference.label && externalReference.label !== externalReference.url
                ? externalReference.label
                : formatSiteLabel(externalReference.url)}
              <ArrowTopRightOnSquareIcon aria-hidden="true" className="size-3 fill-current" />
            </SourcePreviewLink>
          </p>
        ) : null}
      </ObjectCardHead>

      <ObjectSections>
        {node.kind === 'person' && lineage ? <EntityFamily entityId={entityId} onOpenEntity={openEntity} treeShown={treeShown ?? null} /> : null}
        {crossBook.installed.length > 0 || crossBook.available.length > 0 ? (
          <ObjectSection heading="Also appears in">
            {crossBook.installed.length > 0 ? (
              <ul role="list" className="grid min-w-0 gap-0.5">
                {crossBook.installed.map((appearance) => {
                  const showAlias = !sameDisplayLabel(appearance.label, name)
                  return (
                    <li key={`${appearance.workId}|${appearance.entityId}`}>
                      <ObjectRowButton
                        icon={BookOpenIcon}
                        onSelect={() => openEntity(appearance.entityId)}
                        trailing={
                          <span className="shrink-0 text-style-meta tabular-nums">
                            {countLabel(appearance.passageCount, 'passage')}
                          </span>
                        }
                      >
                        <span className="block truncate text-study-ink">{appearance.workTitle}</span>
                        {showAlias ? (
                          <span className="block truncate text-style-meta">as {appearance.label}</span>
                        ) : null}
                      </ObjectRowButton>
                    </li>
                  )
                })}
              </ul>
            ) : null}
            {availableCrossBookList ? (
              crossBook.available.length > 3 ? (
                <div className={crossBook.installed.length > 0 ? '-mx-4 -mb-4 border-t border-study-ink/8' : '-mx-4 -mb-4'}>
                  <Disclosure
                    heading={`Available in ${crossBook.available.length.toLocaleString('en-US')} more books in the Library`}
                  >
                    {availableCrossBookList}
                  </Disclosure>
                </div>
              ) : (
                <div className={crossBook.installed.length > 0 ? 'grid min-w-0 gap-1.5 border-t border-study-ink/8 pt-3' : 'grid min-w-0 gap-1.5'}>
                  <ObjectSubheading>Available in the Library</ObjectSubheading>
                  {availableCrossBookList}
                </div>
              )
            ) : null}
          </ObjectSection>
        ) : null}
        {sections.map((section) => {
          switch (section) {
            case 'key-facts':
              return (
                <ObjectSection key={section} heading="Key facts">
                  <dl className="grid min-w-0 gap-2.5">
                    {keyFacts.map((fact) => (
                      <div key={fact.label} className="grid min-w-0 gap-0.5">
                        <dt className="text-style-meta">{fact.label}</dt>
                        <dd className="text-style-body text-pretty break-words text-study-text">{fact.value}</dd>
                      </div>
                    ))}
                  </dl>
                </ObjectSection>
              )
            case 'appears-in':
              return (
                <EntityAppearances
                  key={section}
                  anchors={anchors}
                  anchorsLoading={anchorsLoading}
                  corpusId={node.corpusId}
                  entityId={entityId}
                  rows={rows}
                  topPlaces={topPlaces}
                  total={rows.length}
                />
              )
            case 'connections':
              return (
                <EntityConnections
                  key={section}
                  closest={closest}
                  focusKind={node.kind}
                  kindOf={kindOf}
                  mentioned={mentioned}
                  nameOf={nameOf}
                  onOpenEntity={openEntity}
                  onOpenConnections={onOpenConnections}
                  totalConnections={connectionCount(incident, entityId)}
                  totalIsPartial={scope.truncated === true}
                />
              )
            case 'your-notes':
              return (
                <ObjectSection key={section} id={notesSectionId} heading="Your notes" count={notes.notes.length || undefined}>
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
              )
            case 'sources':
              return <EntitySourcesDetails key={section} name={name} node={node} places={places} />
          }
        })}
      </ObjectSections>
    </ObjectCard>
  )
}
