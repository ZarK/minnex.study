// How a Standard Ebooks edition of a long novel maps its files onto volumes, books and chapters.

// Standard Ebooks numbers a long novel's files by volume, book and chapter.
function standardEbooksPath(assetId) {
  const [kind, ...numbers] = assetId.split('-')
  if (kind === 'volume' && numbers.length === 1) return `v${numbers[0]}`
  if (kind === 'book' && numbers.length === 2) return `v${numbers[0]}/b${numbers[1]}`
  if (kind === 'chapter' && numbers.length === 3) return `v${numbers[0]}/b${numbers[1]}/c${numbers[2]}`
  if (kind === 'chapter' && numbers.length === 1) return `c${numbers[0]}`
  return assetId
}

const isDividerAsset = (id) => /^(?:volume|part)-\d+$|^book-\d+-\d+$/u.test(id)

export function standardEbooksEdition({ id, resourceId, label, textAssetIds }) {
  const textIds = textAssetIds
  return {
    id,
    resourceId,
    label,
    language: 'eng',
    format: 'standard-ebooks',
    textAssetIds: textIds,
    dividerAssetIds: textIds.filter(isDividerAsset),
    endnotesAssetId: 'endnotes',
    packageAssetId: 'package',
    assetIds: [...textIds, 'endnotes', 'package'],
    divisionPath: standardEbooksPath,
    spinePaths: textIds.filter((assetId) => !isDividerAsset(assetId)).map(standardEbooksPath),
  }
}
