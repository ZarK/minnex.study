import { useMemo, useState, type FormEvent } from 'react'

import type { Address, AddressSchemeId, CorpusTableOfContents, Division, ReadingBook } from '../../domain/corpus'
import { mergeClassNames } from '../merge-class-names'
import { SearchField } from '../primitives'
import { bookSearchText, normaliseForSearch } from './ReadingHome'

export interface ReferenceProblem {
  message: string
  suggestions: readonly string[]
}

export interface PassageNavigatorProperties {
  // The books on this device (Bible, Odyssey, The Three Musketeers…); switching opens the
  // other book where the reader left it.
  corpora: readonly ReadingBook[]
  workId: string
  // The book and chapter being read, to mark them in the lists.
  currentBook: string | null
  currentChapter: number | null
  onChooseBook: (workId: string) => void
  // Reading's home, the list of every book.
  onHome: () => void
  // The Library, to get more books.
  onOpenLibrary: () => void
  onNavigate: (address: Address, label: string, book?: string) => void
  // A typed reference ("Genesis 2:14") or a book title, submitted with Enter. Resolves to
  // null when it opened, or to what went wrong with did-you-mean suggestions.
  onSubmitReference: (text: string) => Promise<ReferenceProblem | null>
  toc: CorpusTableOfContents | null
  // Gentle per-book edition hints for books absent from the first column (e.g. Apocrypha
  // or Old Testament books carried by another open/installed Bible edition).
  bookNotes?: ReadonlyMap<string, { shortLabel: string; fullLabel: string }>
}

// What one counted unit of a book without chapters is called, by how the book is addressed.
const UNIT_WORDS: Readonly<Record<AddressSchemeId, string>> = {
  osis: 'verses',
  cts: 'lines',
  stanza: 'stanzas',
  section: 'sections',
  prose: 'paragraphs',
}

const rowClasses = 'flex min-h-9 w-full items-baseline justify-between gap-3 rounded-md px-2 py-1.5 text-left text-style-body text-study-ink hover:bg-study-overlay focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent'

// The location popover: which book to read, then where in it. "Filter books" narrows the
// list and also takes a reference with Enter; the chapter grid jumps within the book being
// read. Every jump goes through `onNavigate` with an address the server provided — this
// component never parses or builds addresses itself.
// The divisions above each reading division, as the list heads its rows: a book of chapters gets
// none, and War and Peace's chapters sit under "Book I, Part I: 1805".
function divisionGroups(divisions: readonly Division[], above: readonly string[] = []): ReadonlyMap<string, string> {
  const groups = new Map<string, string>()
  for (const division of divisions) {
    if (division.children) {
      for (const [book, group] of divisionGroups(division.children, [...above, division.title])) groups.set(book, group)
    } else if (division.book && above.length > 0) {
      groups.set(division.book, above.join(', '))
    }
  }
  return groups
}

export function PassageNavigator({ corpora, workId, currentBook, currentChapter, onChooseBook, onHome, onOpenLibrary, onNavigate, onSubmitReference, toc, bookNotes }: PassageNavigatorProperties) {
  const [filter, setFilter] = useState('')
  const [problem, setProblem] = useState<ReferenceProblem | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const books = useMemo(() => toc?.books ?? [], [toc])
  const book = books.find((candidate) => candidate.book === currentBook) ?? null
  const chapters = book?.chapters ?? []
  const bookLabel = corpora.find((candidate) => candidate.workId === workId)?.label ?? null
  const groups = useMemo(() => divisionGroups(toc?.divisions ?? []), [toc])

  // The same typed words narrow the installed books by name as well as the parts of this one.
  const filteredBooks = useMemo(() => {
    const query = normaliseForSearch(filter.trim())
    return query ? corpora.filter((candidate) => bookSearchText(candidate).includes(query)) : corpora
  }, [corpora, filter])

  const installedCount = corpora.length
  const shownCount = filteredBooks.length

  const filtered = useMemo(() => {
    const query = normaliseForSearch(filter.trim())
    if (!query) return books
    return books.filter((candidate) => normaliseForSearch(candidate.title).includes(query))
  }, [books, filter])

  const submit = async (text: string) => {
    if (!text.trim() || submitting) return
    setSubmitting(true)
    try {
      setProblem(await onSubmitReference(text))
    } finally {
      setSubmitting(false)
    }
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    void submit(filter)
  }

  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid gap-1.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <h2 className="text-style-label">Your books{installedCount > 1 ? ` (${shownCount === installedCount ? installedCount : `${shownCount} of ${installedCount}`})` : ''}</h2>
          <button type="button" onClick={onHome} className="min-h-9 rounded-md px-2 text-style-body text-study-text underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-study-accent">All books</button>
        </div>
        {corpora.length > 1 ? (
          // Every installed book, in a list that scrolls: none is hidden, and the filter below narrows it.
          <ul role="list" className="grid max-h-44 gap-0.5 overflow-y-auto overscroll-contain rounded-md bg-study-ink/5 p-0.5">
            {filteredBooks.map((candidate) => (
              <li key={candidate.workId}>
                <button
                  type="button"
                  aria-current={candidate.workId === workId ? 'true' : undefined}
                  onClick={() => { if (candidate.workId !== workId) onChooseBook(candidate.workId) }}
                  className={mergeClassNames(
                    'min-h-9 w-full truncate rounded-md px-2.5 py-1.5 text-left text-style-body focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
                    candidate.workId === workId ? 'bg-study-accent-soft font-medium text-study-accent-text' : 'text-study-text hover:bg-study-ink/10',
                  )}
                >
                  {candidate.label}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <button type="button" onClick={onOpenLibrary} className="min-h-9 justify-self-start rounded-md px-2 text-style-body text-study-text underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-study-accent">Get more books</button>
      </div>

      <form onSubmit={handleSubmit} className="grid gap-2">
        <SearchField
          label="Filter books"
          name="reading-location-filter"
          placeholder="Filter books, or type a passage"
          value={filter}
          onChange={(value) => { setFilter(value); setProblem(null) }}
          // The field takes focus when the popover opens (HeaderMenu looks for data-autofocus).
          inputProps={{ enterKeyHint: 'go', ...{ 'data-autofocus': '' } }}
        />
        {problem ? (
          <div role="alert" className="grid gap-2 rounded-lg bg-study-danger/10 p-2.5 text-style-body text-study-danger-text inset-ring inset-ring-study-danger/20">
            <p className="text-pretty">{problem.message}</p>
            {problem.suggestions.length > 0 ? (
              <ul role="list" aria-label="Did you mean" className="flex flex-wrap gap-1.5">
                {problem.suggestions.map((suggestion) => (
                  <li key={suggestion}>
                    <button
                      type="button"
                      onClick={() => { setFilter(suggestion); void submit(suggestion) }}
                      className="min-h-9 rounded-md bg-study-ink/8 px-2 py-1 text-study-ink hover:bg-study-ink/15 focus-visible:outline-2 focus-visible:outline-study-accent"
                    >
                      {suggestion}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </form>

      {!filter.trim() && book && chapters.length > 0 ? (
        <section aria-label={`Chapters of ${book.title}`} className="grid gap-1.5">
          <h2 className="px-1 text-style-label">{book.title}</h2>
          <ul role="list" className="grid grid-cols-6 gap-1">
            {chapters.map((chapter) => {
              const active = chapter.chapter === currentChapter
              return (
                <li key={chapter.chapter}>
                  <button
                    type="button"
                    aria-current={active ? 'true' : undefined}
                    aria-label={`${book.title} ${chapter.chapter}`}
                    onClick={() => onNavigate(chapter.address, `${book.title} ${chapter.chapter}`, book.book)}
                    className={mergeClassNames(
                      'grid min-h-9 w-full place-items-center rounded-md px-1 py-1 text-style-body text-study-ink tabular-nums hover:bg-study-overlay focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
                      active && 'bg-study-accent-soft text-study-accent-text',
                    )}
                  >
                    {chapter.chapter}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

      <section aria-label={bookLabel ? `In ${bookLabel}` : 'Books'} className="grid gap-1.5">
        {books.length > 1 ? <h2 className="px-1 text-style-label">{bookLabel ?? 'Books'}</h2> : null}
        {!toc ? (
          <p role="status" className="px-1 text-style-body text-study-muted">Loading the list of books…</p>
        ) : filtered.length === 0 ? (
          <p className="px-1 text-style-body text-pretty text-study-muted">No book matches. Press Enter to go to it as a passage.</p>
        ) : (
          <ul role="list" className="grid gap-0.5">
            {filtered.map((candidate, index) => {
              const chapterCount = candidate.chapters?.length ?? 0
              const group = groups.get(candidate.book)
              const opensGroup = group && group !== groups.get(filtered[index - 1]?.book ?? '')
              const note = bookNotes?.get(candidate.book)
              return (
                <li key={candidate.book}>
                  {opensGroup ? <h3 className="px-1 pt-2 pb-0.5 text-style-label">{group}</h3> : null}
                  <button
                    type="button"
                    aria-current={candidate.book === currentBook ? 'true' : undefined}
                    onClick={() => onNavigate(candidate.readingAddress, candidate.title, candidate.book)}
                    className={mergeClassNames(rowClasses, candidate.book === currentBook && 'bg-study-accent-soft text-study-accent-text')}
                  >
                    <span className="flex min-w-0 items-baseline gap-1.5">
                      <span className="min-w-0 truncate">{candidate.title}</span>
                      {note ? (
                        <span
                          className="shrink-0 rounded bg-study-ink/8 px-1.5 py-0.5 text-[11px] leading-tight text-study-muted"
                          title={note.fullLabel}
                        >
                          {note.shortLabel}
                        </span>
                      ) : null}
                    </span>
                    {/* Labeled so the number's meaning doesn't flip silently between books
                        (50 chapters for Genesis vs 444 lines for Odyssey Book 1). */}
                    <span className="shrink-0 text-style-meta tabular-nums" title={chapterCount > 0 ? `${chapterCount} chapters` : `${candidate.units} ${UNIT_WORDS[toc.scheme]}`}>
                      {chapterCount > 0 ? chapterCount : candidate.units}
                      <span className="sr-only"> {chapterCount > 0 ? 'chapters' : UNIT_WORDS[toc.scheme]}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
