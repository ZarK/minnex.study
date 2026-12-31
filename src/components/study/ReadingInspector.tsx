import { ArrowPathIcon, DocumentTextIcon, ExclamationTriangleIcon, MapPinIcon, NoSymbolIcon, PencilSquareIcon, UserGroupIcon, UserIcon } from '@heroicons/react/16/solid'
import { useState, type ComponentType, type SVGProps } from 'react'

import type { Alignment, AlignmentKind, ConfidenceLevel, Corpus, Edition, Passage } from '../../domain/corpus'
import type { AppendNoteItem } from '../../domain/notes'
import { mergeClassNames } from '../merge-class-names'
import { AddToNoteButton } from '../notes/AddToNoteButton'
import {
  ObjectActionButton,
  ObjectActions,
  ObjectCard,
  ObjectCardHead,
  ObjectMetaLine,
  ObjectRowButton,
  ObjectSection,
  ObjectSections,
  ObjectTitle,
} from '../objects/ObjectCard'
import { Button } from '../primitives'
import type { EntityRow, LinkedNote } from '../reading/reading-selection'
import { stripAddressPrefix } from './address-display'
import { EditionFacts } from './CorpusEditionPicker'
import { editionChipLabel, splitEditionProvenance } from './edition-chip-label'

// Reading's side panel, named for its subject: the selected passage ("Genesis 2:14") or the
// chapter being read ("Genesis 2"). Both follow the one object anatomy: the name, one meta
// line, at most three actions, then sections only when they have content, with where the
// editions come from collapsed last. A person or place opened from here is the shared
// compact card (EntityObjectPanel), placed by the reading workspace.

// The older Study List inspector still names its save states with this type.
export type SaveStatus = 'error' | 'idle' | 'saved' | 'saving'

const ENTITY_ICONS: Readonly<Record<string, ComponentType<SVGProps<SVGSVGElement>>>> = {
  place: MapPinIcon,
  person: UserIcon,
  group: UserGroupIcon,
}

// "Bible · WEB, ASV"
export function readingMetaParts(corpus: Corpus, editions: readonly Edition[]): readonly string[] {
  const shortLabels = editions.map((edition) => editionChipLabel(edition.label))
  return shortLabels.length > 0 ? [corpus.label, shortLabels.join(', ')] : [corpus.label]
}

export interface ReadingMissingEvidence {
  resourceId: string
  title: string
  sizeLabel?: string
  onInstall: () => void
  installing?: boolean
}

export interface ReadingPassagePanelProperties {
  // What Add to note writes: the selected verse or range.
  addItems: readonly AppendNoteItem[]
  corpus: Corpus
  crossReferences: readonly { display: string; address: string | null }[]
  // Null while the people and places of the selection are still being gathered.
  entities: readonly EntityRow[] | null
  label: string
  matching: {
    baseEditionId: string
    error: boolean
    links: readonly Alignment[]
    onRetry: () => void
    passage: Passage | null
  } | null
  // Shown in place of "No people or places are named here." when the book's people & places
  // evidence resource is not yet installed.
  missingEvidence?: ReadingMissingEvidence | null
  notes: readonly LinkedNote[]
  onOpenEntity: (row: EntityRow) => void
  onOpenNote: (noteId: string) => void
  onReadAddress: (address: string, label: string) => void
  onShowOnMap: () => void
  onWriteNote: () => void
  // Said under the sections that follow the first selected verse when several are selected.
  rangeNotice?: string
  shownEditions: readonly Edition[]
  // The accessible name of Show on map when it shows more than the selection (a chapter).
  showOnMapLabel?: string
  writingNote: boolean
}

export function ReadingPassagePanel({
  addItems,
  corpus,
  crossReferences,
  entities,
  label,
  matching,
  missingEvidence = null,
  notes,
  onOpenEntity,
  onOpenNote,
  onReadAddress,
  onShowOnMap,
  onWriteNote,
  rangeNotice,
  shownEditions,
  showOnMapLabel,
  writingNote,
}: ReadingPassagePanelProperties) {
  const hasPossiblePlaces = entities === null || entities.some((entity) => entity.kind === undefined || entity.kind === 'place')
  return (
    <ObjectCard variant="compact" label={label}>
      <ObjectCardHead>
        <ObjectTitle name={label}>
          <ObjectMetaLine parts={readingMetaParts(corpus, shownEditions)} />
        </ObjectTitle>
        <ObjectActions overflowLabel={`More for ${label}`}>
          <AddToNoteButton items={addItems} size="compact" />
          {hasPossiblePlaces ? (
            <ObjectActionButton primary icon={MapPinIcon} label="Show on map" accessibleLabel={showOnMapLabel} onSelect={onShowOnMap} />
          ) : null}
        </ObjectActions>
      </ObjectCardHead>
      <ObjectSections>
        <ObjectSection heading={`Notes on ${label}`} count={notes.length > 0 ? notes.length : undefined}>
          {notes.length > 0 ? (
            <NoteRows notes={notes} onOpenNote={onOpenNote} />
          ) : (
            <Button tone="ghost" size="compact" className="justify-self-start" disabled={writingNote} onClick={onWriteNote}>
              <PencilSquareIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
              {writingNote ? 'Starting a note…' : 'Write a note'}
            </Button>
          )}
        </ObjectSection>
        <ObjectSection heading={`In ${label}`}>
          {entities === null ? (
            <div role="status" aria-label="Loading people and places" className="grid gap-2">
              <div className="h-4 w-2/3 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />
            </div>
          ) : entities.length === 0 ? (
            missingEvidence ? (
              <MissingEvidenceNotice missingEvidence={missingEvidence} />
            ) : (
              <p className="text-style-body text-pretty text-study-muted">No people or places are named here.</p>
            )
          ) : (
            <EntityRows rows={entities} onOpenEntity={onOpenEntity} />
          )}
        </ObjectSection>
        {crossReferences.length > 0 ? (
          <ObjectSection heading="Related passages">
            {rangeNotice ? <p className="text-style-meta text-pretty">{rangeNotice}</p> : null}
            <ul role="list" className="flex flex-wrap gap-2">
              {crossReferences.map((crossReference, index) => (
                <li key={`${crossReference.display}-${index}`}>
                  {crossReference.address ? (
                    <button
                      type="button"
                      onClick={() => onReadAddress(crossReference.address!, crossReference.display)}
                      className="min-h-9 rounded-md bg-study-ink/8 px-2 py-1 text-style-body text-study-ink hover:bg-study-ink/15 focus-visible:outline-2 focus-visible:outline-study-accent"
                    >
                      {crossReference.display}
                    </button>
                  ) : (
                    // The publisher's apparatus verbatim when its target is not a passage
                    // on this device — shown, never a dead link.
                    <span className="px-2 py-1 text-style-body text-study-muted">{crossReference.display}</span>
                  )}
                </li>
              ))}
            </ul>
          </ObjectSection>
        ) : null}
        {matching && shownEditions.length > 1 ? (
          <ObjectSection heading="Matching text">
            {rangeNotice ? <p className="text-style-meta text-pretty">{rangeNotice}</p> : null}
            {matching.error ? (
              <AlignmentProblem onRetry={matching.onRetry} />
            ) : (
              <AlignmentRows
                links={matching.links}
                baseEditionId={matching.baseEditionId}
                corpus={corpus}
                editions={shownEditions}
                onReadAddress={onReadAddress}
                passage={matching.passage}
              />
            )}
          </ObjectSection>
        ) : null}
        <AboutTheseEditions editions={shownEditions} />
      </ObjectSections>
    </ObjectCard>
  )
}

export interface ReadingChapterPanelProperties {
  corpus: Corpus
  entities: readonly EntityRow[]
  label: string
  // Shown in place of "No people or places are marked in this chapter." when the book's
  // people & places evidence resource is not yet installed.
  missingEvidence?: ReadingMissingEvidence | null
  notes: readonly LinkedNote[]
  onOpenEntity: (row: EntityRow) => void
  onOpenNote: (noteId: string) => void
  onShowOnMap: () => void
  shownEditions: readonly Edition[]
}

const CHAPTER_ENTITY_PREVIEW = 8

// The chapter being read, when nothing is selected: the reader's notes in it, its people and
// places in the order they appear, and the way to see those places on the map.
export function ReadingChapterPanel({ corpus, entities, label, missingEvidence = null, notes, onOpenEntity, onOpenNote, onShowOnMap, shownEditions }: ReadingChapterPanelProperties) {
  const [showAll, setShowAll] = useState(false)
  const visible = showAll ? entities : entities.slice(0, CHAPTER_ENTITY_PREVIEW)
  const hasPossiblePlaces = entities.length > 0 && entities.some((entity) => entity.kind === undefined || entity.kind === 'place')
  return (
    <ObjectCard variant="compact" label={label}>
      <ObjectCardHead>
        <ObjectTitle name={label}>
          <ObjectMetaLine parts={readingMetaParts(corpus, shownEditions)} />
        </ObjectTitle>
        {hasPossiblePlaces ? (
          <ObjectActions overflowLabel={`More for ${label}`}>
            <ObjectActionButton primary icon={MapPinIcon} label="Show these places on the map" onSelect={onShowOnMap} />
          </ObjectActions>
        ) : null}
      </ObjectCardHead>
      <ObjectSections>
        {notes.length > 0 ? (
          <ObjectSection heading={`Your notes in ${label}`} count={notes.length}>
            <NoteRows notes={notes} onOpenNote={onOpenNote} />
          </ObjectSection>
        ) : null}
        <ObjectSection heading={`People and places in ${label}`} count={entities.length > 0 ? entities.length : undefined}>
          {entities.length === 0 ? (
            missingEvidence ? (
              <MissingEvidenceNotice missingEvidence={missingEvidence} />
            ) : (
              <p className="text-style-body text-pretty text-study-muted">No people or places are marked in this chapter.</p>
            )
          ) : (
            <>
              <EntityRows rows={visible} onOpenEntity={onOpenEntity} />
              {entities.length > CHAPTER_ENTITY_PREVIEW ? (
                <Button tone="ghost" size="compact" className="justify-self-start" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
                  {showAll ? 'Show fewer' : `Show all ${entities.length}`}
                </Button>
              ) : null}
            </>
          )}
        </ObjectSection>
        <AboutTheseEditions editions={shownEditions} />
      </ObjectSections>
    </ObjectCard>
  )
}

function MissingEvidenceNotice({ missingEvidence }: { missingEvidence: ReadingMissingEvidence }) {
  const detail = missingEvidence.sizeLabel
    ? `Install ${missingEvidence.title} (${missingEvidence.sizeLabel}) to highlight names and open them on the map.`
    : `Install ${missingEvidence.title} to highlight names and open them on the map.`
  return (
    <div className="grid justify-items-start gap-2">
      <p className="text-style-body text-pretty text-study-muted">{detail}</p>
      <Button
        tone="secondary"
        size="compact"
        disabled={missingEvidence.installing}
        onClick={missingEvidence.onInstall}
      >
        {missingEvidence.installing ? 'Installing…' : 'Install people & places'}
      </Button>
    </div>
  )
}

function NoteRows({ notes, onOpenNote }: { notes: readonly LinkedNote[]; onOpenNote: (noteId: string) => void }) {
  return (
    <ul role="list" className="grid gap-0.5">
      {notes.map((note) => (
        <li key={note.noteId}>
          <ObjectRowButton icon={DocumentTextIcon} onSelect={() => onOpenNote(note.noteId)}>
            {note.title || 'Untitled note'}
          </ObjectRowButton>
        </li>
      ))}
    </ul>
  )
}

function EntityRows({ onOpenEntity, rows }: { onOpenEntity: (row: EntityRow) => void; rows: readonly EntityRow[] }) {
  return (
    <ul role="list" className="grid gap-0.5">
      {rows.map((row) => (
        <li key={row.id}>
          <ObjectRowButton icon={row.kind ? ENTITY_ICONS[row.kind] : undefined} onSelect={() => onOpenEntity(row)}>
            {row.label}
          </ObjectRowButton>
        </li>
      ))}
    </ul>
  )
}

// Where each shown edition's text comes from, its rights, and how to credit it.
export function AboutTheseEditions({ editions }: { editions: readonly Edition[] }) {
  if (editions.length === 0) return null
  return (
    <ObjectSection collapsible heading="About these editions" storageKey="reading-about-editions">
      <div className="grid min-w-0 gap-4">
        {editions.map((edition) => {
          const { title, provenance } = splitEditionProvenance(edition.label)
          const provenanceText = provenance ? `${provenance.charAt(0).toUpperCase()}${provenance.slice(1)}` : null
          return (
            <div key={edition.id} className="grid min-w-0 gap-1.5">
              <p className="text-style-body font-medium text-pretty text-study-ink">{title}</p>
              {provenanceText ? <p className="text-style-meta text-pretty text-study-muted">{provenanceText}</p> : null}
              <dl className="grid min-w-0 grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 text-style-meta">
                <EditionFacts edition={edition} />
              </dl>
            </div>
          )
        })}
      </div>
    </ObjectSection>
  )
}

// Distinct from AlignmentRows' honest "This part is not in …" result: that state means the
// request succeeded and the publisher genuinely provides no mapping here. This one means the
// request itself never completed, so nothing is known either way.
function AlignmentProblem({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="grid gap-2">
      <p className="flex items-center gap-2 text-style-body text-study-danger-text">
        <ExclamationTriangleIcon aria-hidden="true" className="size-4 h-lh shrink-0 fill-study-danger-text" />
        The matching text couldn't be loaded.
      </p>
      <Button tone="ghost" size="compact" onClick={onRetry} className="justify-self-start">
        <ArrowPathIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
        Try again
      </Button>
    </div>
  )
}

function AlignmentRows({ baseEditionId, corpus, editions, links, onReadAddress, passage }: {
  baseEditionId: string
  corpus: Corpus
  editions: readonly Edition[]
  links: readonly Alignment[]
  onReadAddress: (address: string, label: string) => void
  passage: Passage | null
}) {
  const targets = editions.filter((edition) => edition.id !== baseEditionId)
  return (
    <div className="grid gap-4">
      {targets.map((edition) => {
        const link = links.find((candidate) => candidate.targetEditionId === edition.id)
        if (!link || link.kind === 'unavailable') {
          return (
            <p key={edition.id} className="flex items-center gap-2 text-style-body text-pretty text-study-text">
              <NoSymbolIcon aria-hidden="true" className="size-4 shrink-0 fill-study-faint" />
              This part is not in {edition.label}.
            </p>
          )
        }
        return (
          <div key={edition.id} className="grid min-w-0 gap-2">
            <div className="flex min-w-0 items-center justify-between gap-3 text-style-body">
              <span className="min-w-0 truncate text-study-text">{edition.label}</span>
              <span className="shrink-0 text-study-muted">{alignmentKindLabel(link.kind)}</span>
            </div>
            <ul role="list" className="flex flex-wrap gap-x-2 gap-y-1 text-style-body text-study-muted">
              {link.targetAddresses.map((address) => {
                const display = displayForAddress(passage, edition.id, address, corpus)
                return (
                  <li key={address}>
                    <button
                      type="button"
                      onClick={() => onReadAddress(address, display)}
                      className="rounded-sm underline decoration-dotted underline-offset-2 hover:text-study-text focus-visible:outline-2 focus-visible:outline-study-accent"
                    >
                      {display}
                    </button>
                  </li>
                )
              })}
            </ul>
            <ConfidenceMeter level={link.confidence} />
          </div>
        )
      })}
    </div>
  )
}

function ConfidenceMeter({ level }: { level: ConfidenceLevel }) {
  const filled = level === 'high' ? 5 : level === 'medium' ? 3 : 1
  const label = level === 'high' ? 'Strong match' : level === 'medium' ? 'Good match' : 'Loose match'
  return (
    <span className="inline-flex items-center gap-2">
      <span className="text-style-body font-medium text-study-text">{label}</span>
      <span aria-hidden="true" className="inline-flex items-center gap-0.5">
        {Array.from({ length: 5 }, (_, index) => (
          <span key={index} className={mergeClassNames('size-1.5 rounded-full', index < filled ? 'bg-study-success' : 'bg-study-ink/15')} />
        ))}
      </span>
    </span>
  )
}

function alignmentKindLabel(kind: AlignmentKind) {
  if (kind === 'one-to-one') return 'Same passage'
  if (kind === 'one-to-many') return 'Continues nearby'
  if (kind === 'many-to-one') return 'Combined here'
  return 'No matching text'
}

function displayForAddress(passage: Passage | null, editionId: string, address: string, corpus: Corpus) {
  const unit = passage?.editions.find((entry) => entry.editionId === editionId)?.units.find((candidate) => candidate.address === address)
  return unit?.displayAddress ?? stripAddressPrefix(address, corpus)
}
