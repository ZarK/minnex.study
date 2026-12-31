// Reading helpers the Works of the classical shelf share: runs of numbered divisions, the
// volumes of a set pinned file by file, and Standard Ebooks editions set book by book.

/** The paths `prefix` + each number from `from` to `to`: divisionRun('b2/c', 1, 3) is b2/c1, b2/c2, b2/c3. */
export const divisionRun = (prefix, from, to) => Array.from({ length: to - from + 1 }, (_, index) => `${prefix}${from + index}`)

/** The one file of a volume pinned on its own, under the volume's id, so a set's files do not share a name. */
export const volumeAssets = (assets, id) => assets.map((asset) => ({ ...asset, id, name: id }))

/**
 * A Standard Ebooks edition whose files are whole books ("book-3"), chapters, or named front
 * matter. `paths` maps a file id, or the id of a section inside a file, to its division path;
 * a file id it leaves out is read under a path made from its own id ("book-3" is b3,
 * "chapter-12" is c12, "preface" is preface).
 */
export function bookByBookEdition({ id, resourceId, label, textAssetIds, paths = {}, dividerAssetIds = [], endnotes = true, headingArguments = false, spinePaths }) {
  const divisionPath = (assetId) => {
    if (paths[assetId]) return paths[assetId]
    const numbered = assetId.match(/^(book|chapter)-(\d+)$/u)
    return numbered ? `${numbered[1][0]}${numbered[2]}` : assetId
  }
  return {
    id,
    resourceId,
    label,
    language: 'eng',
    format: 'standard-ebooks',
    textAssetIds,
    dividerAssetIds,
    ...(endnotes ? { endnotesAssetId: 'endnotes' } : {}),
    packageAssetId: 'package',
    assetIds: [...textAssetIds, ...(endnotes ? ['endnotes'] : []), 'package'],
    divisionPath,
    ...(headingArguments ? { headingArguments: true } : {}),
    spinePaths,
  }
}

const ROMAN_DIGITS = { I: 1, V: 5, X: 10, L: 50, C: 100 }

/** The number a Roman numeral stands for: romanNumber('XIV') is 14. */
export function romanNumber(numeral) {
  const digits = [...numeral.toUpperCase()].map((letter) => ROMAN_DIGITS[letter])
  return digits.reduce((total, digit, index) => total + (digit < (digits[index + 1] ?? 0) ? -digit : digit), 0)
}
