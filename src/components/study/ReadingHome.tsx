import { BookOpenIcon, PlusIcon } from '@heroicons/react/16/solid'
import { useMemo, useState } from 'react'

import type { ReadingBook } from '../../domain/corpus'
import { mergeClassNames } from '../merge-class-names'
import { Button, SearchField } from '../primitives'

export const normaliseForSearch = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US')

// A book is found by its title or its author's name.
export const bookSearchText = (book: ReadingBook) => normaliseForSearch(`${book.label} ${book.works.flatMap((work) => work.authors ?? []).join(' ')}`)

export interface ReadingHomeProperties {
  // Every book on this device, in the order the Library lists them.
  books: readonly ReadingBook[]
  // The book the reader was in, so one press goes back to it where they left it.
  currentWorkId: string | null
  onOpenBook: (workId: string) => void
  onOpenLibrary: () => void
}

// Reading's home: a calm, scannable list of every installed book with quick resume and filtering.
export function ReadingHome({ books, currentWorkId, onOpenBook, onOpenLibrary }: ReadingHomeProperties) {
  const [filter, setFilter] = useState('')
  const wanted = normaliseForSearch(filter.trim())
  const shown = useMemo(() => (wanted ? books.filter((book) => bookSearchText(book).includes(wanted)) : books), [books, wanted])
  const current = books.find((book) => book.workId === currentWorkId) ?? null
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-5 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="grid gap-1">
          <h2 className="font-serif text-balance text-2xl font-medium text-study-ink">Your books</h2>
          <p className="text-style-meta text-study-muted">
            {books.length.toLocaleString('en-US')} {books.length === 1 ? 'book' : 'books'} on this device
          </p>
        </div>
        {current ? (
          <Button tone="primary" size="compact" onClick={() => onOpenBook(current.workId)}>
            <BookOpenIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
            Continue {current.label}
          </Button>
        ) : null}
      </div>
      {books.length > 6 ? (
        <SearchField label="Filter books" name="reading-home-filter" placeholder="Filter books" value={filter} onChange={setFilter} />
      ) : null}
      {shown.length === 0 ? <p role="status" className="text-style-body text-study-muted">No matching books on this device.</p> : null}
      <ul role="list" aria-label="Your books" className="grid gap-2 sm:grid-cols-2">
        {shown.map((book) => {
          const editionCount = book.editions.filter((edition) => edition.installed).length
          const authors = [...new Set(book.works.flatMap((work) => work.authors ?? []))].join(', ')
          const detail = [authors || null, editionCount > 1 ? `${editionCount} editions` : null].filter(Boolean).join(' · ')
          const active = book.workId === currentWorkId
          return (
            <li key={book.workId} className="min-w-0">
              <button
                type="button"
                aria-current={active ? 'true' : undefined}
                onClick={() => onOpenBook(book.workId)}
                className={mergeClassNames(
                  'flex min-h-12 w-full min-w-0 items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
                  active
                    ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/30'
                    : 'bg-study-surface text-study-ink inset-ring inset-ring-study-ink/8 hover:bg-study-elevated',
                )}
              >
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate font-serif text-base font-medium">{book.label}</span>
                  {detail ? <span className={mergeClassNames('truncate text-style-meta', active ? 'text-study-accent-text/80' : 'text-study-muted')}>{detail}</span> : null}
                </span>
                {active ? <span className="shrink-0 text-style-meta font-medium">Reading</span> : null}
              </button>
            </li>
          )
        })}
      </ul>
      <div>
        <Button tone="secondary" size="compact" onClick={onOpenLibrary}>
          <PlusIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          Browse Library
        </Button>
      </div>
    </div>
  )
}
