import { ArrowDownIcon, ArrowUpIcon, InformationCircleIcon } from '@heroicons/react/16/solid'
import { useId, useState } from 'react'

import type { Corpus, Edition } from '../../domain/corpus'
import { mergeClassNames } from '../merge-class-names'
import { IconButton } from '../primitives'
import { moveEdition, toggleEdition } from '../reading/reading-session'

export interface EditionsPickerProperties {
  corpus: Corpus
  onChange: (editionIds: readonly string[]) => void
  onOpenLibrary: () => void
  // The shown editions in column order; the first column is the one a selection follows.
  shownEditionIds: readonly string[]
}

const checkboxClasses = 'size-4 shrink-0 appearance-none rounded-sm border border-study-ink/15 bg-study-ink/5 checked:border-study-accent checked:bg-study-accent focus-visible:outline-2 focus-visible:outline-study-accent disabled:cursor-not-allowed'

// The editions popover: the editions of this book that are on this device, each shown or
// not, in column order (↑ ↓), with ⓘ for where the text comes from and its rights. Editions
// that are not on this device live in the Library, one link away.
export function EditionsPicker({ corpus, onChange, onOpenLibrary, shownEditionIds }: EditionsPickerProperties) {
  const installed = corpus.editions.filter((edition) => edition.installed)
  const shown = shownEditionIds
    .map((editionId) => installed.find((edition) => edition.id === editionId))
    .filter((edition): edition is Edition => edition !== undefined)
  const others = installed.filter((edition) => !shownEditionIds.includes(edition.id))
  const elsewhere = corpus.editions.length - installed.length

  return (
    <div className="grid min-w-0 gap-3">
      <p className="text-pretty text-style-meta">Shown side by side, first column first. Selected verses are matched against the first column.</p>
      <ul role="list" aria-label="Shown editions" className="grid gap-1">
        {shown.map((edition, index) => (
          <EditionRow
            key={edition.id}
            edition={edition}
            shown
            lastShown={shown.length === 1}
            onToggle={(checked) => onChange(toggleEdition(shownEditionIds, edition.id, checked))}
            onMove={{
              earlier: index > 0 ? () => onChange(moveEdition(shownEditionIds, edition.id, -1)) : undefined,
              later: index < shown.length - 1 ? () => onChange(moveEdition(shownEditionIds, edition.id, 1)) : undefined,
            }}
          />
        ))}
      </ul>
      {others.length > 0 ? (
        <ul role="list" aria-label="More editions on this device" className="grid gap-1 border-t panel-divider pt-2">
          {others.map((edition) => (
            <EditionRow
              key={edition.id}
              edition={edition}
              shown={false}
              lastShown={false}
              onToggle={(checked) => onChange(toggleEdition(shownEditionIds, edition.id, checked))}
            />
          ))}
        </ul>
      ) : null}
      {elsewhere > 0 ? (
        <button
          type="button"
          onClick={onOpenLibrary}
          className="justify-self-start rounded-sm text-style-body text-study-accent-text underline decoration-study-accent/40 underline-offset-2 hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
        >
          {elsewhere} more edition{elsewhere === 1 ? '' : 's'} in the Library
        </button>
      ) : null}
    </div>
  )
}

function EditionRow({ edition, lastShown, onMove, onToggle, shown }: {
  edition: Edition
  lastShown: boolean
  onMove?: { earlier?: () => void; later?: () => void }
  onToggle: (checked: boolean) => void
  shown: boolean
}) {
  const [aboutOpen, setAboutOpen] = useState(false)
  const aboutId = useId()
  return (
    <li className="grid min-w-0 gap-1">
      <div className="flex min-w-0 items-center gap-1">
        <label
          title={lastShown ? 'Keep at least one edition shown.' : undefined}
          className="flex min-h-9 min-w-0 flex-1 items-center gap-2.5 rounded-md px-1.5 py-1 text-style-body"
        >
          <input
            type="checkbox"
            name={`edition-${edition.id}`}
            checked={shown}
            disabled={lastShown}
            aria-label={lastShown ? `${edition.label} — keep at least one edition shown` : undefined}
            onChange={(event) => onToggle(event.target.checked)}
            className={checkboxClasses}
          />
          <span className="min-w-0 flex-1 truncate text-study-text" title={edition.label}>{edition.label}</span>
        </label>
        {onMove ? (
          <>
            <IconButton label={`Move ${edition.label} earlier`} disabled={!onMove.earlier} onClick={onMove.earlier} className="size-9">
              <ArrowUpIcon aria-hidden="true" className="size-4 fill-current" />
            </IconButton>
            <IconButton label={`Move ${edition.label} later`} disabled={!onMove.later} onClick={onMove.later} className="size-9">
              <ArrowDownIcon aria-hidden="true" className="size-4 fill-current" />
            </IconButton>
          </>
        ) : null}
        <IconButton
          label={`About ${edition.label}`}
          aria-expanded={aboutOpen}
          aria-controls={aboutId}
          onClick={() => setAboutOpen(!aboutOpen)}
          className={mergeClassNames('size-9', aboutOpen && 'text-study-ink')}
        >
          <InformationCircleIcon aria-hidden="true" className="size-4 fill-current" />
        </IconButton>
      </div>
      {aboutOpen ? (
        <dl id={aboutId} className="ms-8 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-md bg-study-ink/4 p-2 text-style-meta">
          <EditionFacts edition={edition} />
        </dl>
      ) : null}
    </li>
  )
}

// Where an edition's text comes from, its rights, and how to credit it, as the source states
// them.
export function EditionFacts({ edition }: { edition: Edition }) {
  const rows = [
    { label: 'Source', value: edition.sourceName },
    { label: 'Rights', value: edition.rights },
    { label: 'Credit', value: edition.attribution },
  ].filter((row) => row.value && row.value.trim().length > 0)
  if (rows.length === 0) return <div className="col-span-2 text-pretty">No source details came with this edition.</div>
  return (
    <>
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-study-muted">{row.label}</dt>
          <dd className="min-w-0 text-pretty break-words text-study-text">{row.value}</dd>
        </div>
      ))}
    </>
  )
}
