// How a Standard Ebooks edition of a book of travels, a history or a volume of letters maps its
// files onto divisions. Such a book prints a summary under each chapter number, names the sources
// of its quotations, and calls its divisions by their own words (a letter, an appendix), so its
// edition reads all three. A file that holds only a picture (a frontispiece, a sheet of maps) has
// no reading text and is left out of the download.

const chapterPath = (assetId) => assetId.match(/^chapter-(\d+)$/u)?.[1]

/** The pinned files of the edition without the files it leaves out. */
export function standardEbooksNonfictionAssets(assets, leaveOut = []) {
  return assets.filter((asset) => !leaveOut.includes(asset.id))
}

export function standardEbooksNonfictionEdition({ id, resourceId, label, textAssetIds, assets, leaveOut = [] }) {
  const textIds = textAssetIds.filter((assetId) => !leaveOut.includes(assetId))
  const hasEndnotes = assets.some((asset) => asset.id === 'endnotes')
  const divisionPath = (assetId) => (chapterPath(assetId) ? `c${chapterPath(assetId)}` : assetId)
  return {
    id,
    resourceId,
    label,
    language: 'eng',
    format: 'standard-ebooks',
    textAssetIds: textIds,
    ...(hasEndnotes ? { endnotesAssetId: 'endnotes' } : {}),
    packageAssetId: 'package',
    assetIds: [...textIds, ...(hasEndnotes ? ['endnotes'] : []), 'package'],
    divisionPath,
    headerText: true,
    printedTitles: true,
    spinePaths: textIds.map(divisionPath),
  }
}
