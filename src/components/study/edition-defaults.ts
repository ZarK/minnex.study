// The reading workspace's edition defaults (design/18-reading-defaults.png): a
// first-opened book shows exactly two comfortable columns — the primary edition plus
// one comparison — and every further edition is an explicit add.
//
// Kept dependency-free on purpose: tests/edition-defaults.test.mjs imports this module
// directly under Node's type stripping, so only erasable TypeScript syntax may appear.

export interface EditionLike {
  id: string
  installed: boolean
}

export function defaultEditionSelection(corpus: { editions: readonly EditionLike[] }): readonly string[] {
  return corpus.editions.filter((edition) => edition.installed).slice(0, 2).map((edition) => edition.id)
}

// The stored per-book key ("corpusId:bookId"); corpora without book structure key on
// the corpus alone so their one reading surface still remembers its choice.
export function editionBookKey(corpusId: string, bookId: string | null | undefined): string {
  return bookId ? `${corpusId}:${bookId}` : corpusId
}

export interface BookTransitionPlan {
  record: { bookKey: string; editions: readonly string[] } | null
  apply: readonly string[] | null
}

// Crossing into a book decides two things. Record: the key being left may remember the
// current columns only when it belongs to the current collection — after a collection
// switch the shown editions are already the new collection's, and writing them under
// the old collection's key would corrupt that book's remembered choice. Apply: the
// incoming book shows its saved, still-installed selection when it has one; otherwise
// turning books/sections within the same work preserves the reader's active editions
// (filtered to still-installed editions that carry the incoming book when known), falling
// back to the two-edition default only when none of the active editions are available.
// Nothing is applied when the resulting columns equal what is already shown.
export function planBookTransition(input: {
  corpus: { id: string; workId?: string; editions: readonly EditionLike[] }
  currentBookKey: string
  previousBookKey: string
  currentEditions: readonly string[]
  editionsByBook?: Readonly<Record<string, readonly string[]>>
  // Installed edition ids that actually contain the incoming book, when known (e.g.
  // Apocrypha / OT books absent from NT-only or 66-book editions). Keeps a newly opened
  // book from switching to default editions that lack it.
  bookEditions?: readonly string[]
}): BookTransitionPlan {
  const { corpus, currentBookKey, previousBookKey, currentEditions, editionsByBook, bookEditions } = input
  const collectionId = corpus.workId ?? corpus.id
  const previousIsSameCorpus =
    previousBookKey === collectionId || previousBookKey.startsWith(`${collectionId}:`)
  const record = previousIsSameCorpus
    ? { bookKey: previousBookKey, editions: currentEditions }
    : null
  const installedIds = new Set(corpus.editions.filter((edition) => edition.installed).map((edition) => edition.id))
  const availableSet = bookEditions && bookEditions.length > 0
    ? new Set(bookEditions.filter((editionId) => installedIds.has(editionId)))
    : null
  const saved = editionsByBook?.[currentBookKey] ?? []
  const installedSaved = saved.filter((editionId) => installedIds.has(editionId))
  const savedHasBook = installedSaved.length > 0 && (!availableSet || availableSet.size === 0 || installedSaved.some((editionId) => availableSet.has(editionId)))
  const installedCurrent = currentEditions.filter((editionId) => installedIds.has(editionId))

  let next: readonly string[]
  if (savedHasBook) {
    next = installedSaved
  } else if (previousIsSameCorpus) {
    // Preserve the reader's active editions when turning books/sections in the same work
    // (e.g. Odyssey Book 3 in a single translation -> Book 4 stays in that translation),
    // falling back to defaults only when none of the active editions are available here.
    if (availableSet && availableSet.size > 0) {
      const openCarrying = installedCurrent.filter((editionId) => availableSet.has(editionId))
      next = openCarrying.length > 0
        ? openCarrying
        : corpus.editions.filter((edition) => edition.installed && availableSet.has(edition.id)).slice(0, 2).map((edition) => edition.id)
    } else {
      next = installedCurrent.length > 0
        ? installedCurrent
        : defaultEditionSelection(corpus)
    }
  } else if (availableSet && availableSet.size > 0) {
    // Prefer open editions that carry the incoming book so parallel choices stay intact
    // (e.g. Column 2 KJV with Apocrypha leads when entering Tobit from NT-only Column 1),
    // falling back to up to two installed editions that carry the book.
    const openCarrying = installedCurrent.filter((editionId) => availableSet.has(editionId))
    next = openCarrying.length > 0
      ? openCarrying.slice(0, 2)
      : corpus.editions.filter((edition) => edition.installed && availableSet.has(edition.id)).slice(0, 2).map((edition) => edition.id)
  } else if (installedCurrent.length > 0) {
    next = installedCurrent
  } else {
    next = defaultEditionSelection(corpus)
  }

  const applies =
    next.length > 0 &&
    (next.length !== currentEditions.length ||
      next.some((editionId, index) => editionId !== currentEditions[index]))
  return { record, apply: applies ? next : null }
}
