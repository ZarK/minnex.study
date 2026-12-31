// A Standard Ebooks novel as its files divide it: chapters alone ("chapter-12"), or books, parts
// or volumes holding chapters, numbered inside each ("chapter-2-7") or straight through
// ("book-2", then "chapter-21").

const CONTAINER_LETTERS = { book: 'b', part: 'p', volume: 'v' }

// Each file's place in the division tree, in spine order. A named file (a preface, an epilogue)
// stands on its own, outside the book it follows.
function novelPaths(textAssetIds) {
  const paths = new Map()
  let container = null
  for (const assetId of textAssetIds) {
    const [kind, ...numbers] = assetId.split('-')
    const numbered = numbers.length > 0 && numbers.every((number) => /^\d+$/u.test(number))
    if (numbered && CONTAINER_LETTERS[kind] && numbers.length === 1) {
      container = `${CONTAINER_LETTERS[kind]}${numbers[0]}`
      paths.set(assetId, container)
    } else if (numbered && kind === 'chapter' && numbers.length === 2) {
      const letter = container ? container[0] : 'b'
      paths.set(assetId, `${letter}${numbers[0]}/c${numbers[1]}`)
    } else if (numbered && kind === 'chapter' && numbers.length === 1) {
      paths.set(assetId, container ? `${container}/c${numbers[0]}` : `c${numbers[0]}`)
    } else {
      container = null
      paths.set(assetId, assetId)
    }
  }
  return paths
}

const isContainerAsset = (id) => /^(?:book|part|volume)-\d+$/u.test(id)

/**
 * The edition row of a Standard Ebooks novel. `assets` are the pinned files, so the endnotes are
 * read only when the edition has them. `openings` names the container files that also hold text
 * of their own (a book that opens with pages before its first chapter).
 */
export function standardEbooksNovelEdition({ id, resourceId, label, textAssetIds, assets, openings = [] }) {
  const paths = novelPaths(textAssetIds)
  const hasEndnotes = assets.some((asset) => asset.id === 'endnotes')
  const dividerAssetIds = textAssetIds.filter(isContainerAsset)
  return {
    id,
    resourceId,
    label,
    language: 'eng',
    format: 'standard-ebooks',
    textAssetIds,
    dividerAssetIds,
    // A chapter's motto stands with its heading and is read, and a glossary keeps its words.
    headerText: true,
    glossaryEntries: true,
    ...(hasEndnotes ? { endnotesAssetId: 'endnotes' } : {}),
    packageAssetId: 'package',
    assetIds: [...textAssetIds, ...(hasEndnotes ? ['endnotes'] : []), 'package'],
    divisionPath: (assetId) => paths.get(assetId) ?? null,
    spinePaths: textAssetIds.flatMap((assetId) => {
      if (!isContainerAsset(assetId)) return [paths.get(assetId)]
      return openings.includes(assetId) ? [`${paths.get(assetId)}/opening`] : []
    }),
  }
}
