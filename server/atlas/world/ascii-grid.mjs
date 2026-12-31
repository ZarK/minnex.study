// ESRI ASCII grid parsing for the HYDE 3.3 land-use rasters (issue #44). The
// format is a small header (ncols/nrows/corner/cellsize/nodata) followed by
// row-major cell values, north row first. The parser reads straight from the
// bytes a zip entry yields — no temporary files — and fails loudly on a
// malformed header or a truncated body rather than returning a partial grid.

const HEADER_KEYS = new Set(['ncols', 'nrows', 'xllcorner', 'yllcorner', 'cellsize', 'nodata_value'])
const MAX_GRID_CELLS = 40_000_000

export function parseAsciiGrid(bytes) {
  // Scan the original bytes. A latin1 string copy of a HYDE grid is another
  // ~80 MB on the heap, and twelve snapshots times several variables would
  // keep those copies alive across a single atlas transaction.
  const buffer = Buffer.isBuffer(bytes)
    ? bytes
    : Buffer.from(String(bytes ?? ''), 'latin1')
  if (buffer.length === 0 || isAsciiWhitespaceRange(buffer, 0, buffer.length)) {
    throw new Error('ASCII_GRID_EMPTY')
  }

  const header = {}
  let cursor = 0
  // The header is at most six "key value" lines; stop at the first line that
  // does not start with a known key.
  for (let line = 0; line < 8; line += 1) {
    const lineEnd = buffer.indexOf(10, cursor)
    if (lineEnd === -1) throw new Error('ASCII_GRID_HEADER_TRUNCATED')
    const row = buffer.toString('latin1', cursor, lineEnd).trim()
    const match = /^([A-Za-z_]+)\s+(-?[\d.eE+]+)$/.exec(row)
    if (!match || !HEADER_KEYS.has(match[1].toLowerCase())) break
    header[match[1].toLowerCase()] = Number(match[2])
    cursor = lineEnd + 1
  }

  const ncols = header.ncols
  const nrows = header.nrows
  if (!Number.isInteger(ncols) || !Number.isInteger(nrows) || ncols <= 0 || nrows <= 0) {
    throw new Error('ASCII_GRID_HEADER_INVALID')
  }
  if (ncols * nrows > MAX_GRID_CELLS) throw new Error('ASCII_GRID_TOO_LARGE')
  for (const key of ['xllcorner', 'yllcorner', 'cellsize']) {
    if (!Number.isFinite(header[key])) throw new Error('ASCII_GRID_HEADER_INVALID')
  }

  const nodata = Number.isFinite(header.nodata_value) ? header.nodata_value : -9999
  const values = new Float32Array(ncols * nrows)
  let filled = 0
  // A hand-rolled number scanner: the body is ~9 million tokens per HYDE grid
  // and split()/regex allocation would dominate the build.
  const length = buffer.length
  while (cursor < length && filled < values.length) {
    while (cursor < length) {
      const code = buffer[cursor]
      if (code !== 32 && code !== 10 && code !== 13 && code !== 9) break
      cursor += 1
    }
    if (cursor >= length) break
    let end = cursor + 1
    while (end < length) {
      const code = buffer[end]
      if (code === 32 || code === 10 || code === 13 || code === 9) break
      end += 1
    }
    const value = Number(buffer.toString('latin1', cursor, end))
    if (Number.isNaN(value)) throw new Error('ASCII_GRID_VALUE_INVALID')
    values[filled] = value
    filled += 1
    cursor = end
  }
  if (filled !== values.length) throw new Error('ASCII_GRID_BODY_TRUNCATED')

  return {
    ncols,
    nrows,
    xllcorner: header.xllcorner,
    yllcorner: header.yllcorner,
    cellsize: header.cellsize,
    nodata,
    values,
  }
}

function isAsciiWhitespaceRange(buffer, start, end) {
  for (let index = start; index < end; index += 1) {
    const code = buffer[index]
    if (code !== 32 && code !== 10 && code !== 13 && code !== 9) return false
  }
  return true
}

// Sums fine cells into a coarse grid (factor fine cells per coarse cell along
// each axis), skipping nodata. Returns { ncols, nrows, values } in the same
// north-first row order with matching georeferencing math left to the caller.
export function coarsenGridSum(grid, factor) {
  if (!Number.isInteger(factor) || factor <= 0) throw new Error('ASCII_GRID_FACTOR_INVALID')
  if (grid.ncols % factor !== 0 || grid.nrows % factor !== 0) throw new Error('ASCII_GRID_FACTOR_MISMATCH')
  const ncols = grid.ncols / factor
  const nrows = grid.nrows / factor
  const values = new Float64Array(ncols * nrows)
  for (let row = 0; row < grid.nrows; row += 1) {
    const coarseRow = Math.floor(row / factor)
    for (let column = 0; column < grid.ncols; column += 1) {
      const value = grid.values[row * grid.ncols + column]
      if (value === grid.nodata || Number.isNaN(value)) continue
      values[coarseRow * ncols + Math.floor(column / factor)] += value
    }
  }
  return { ncols, nrows, values }
}

// Positive-cell total for a HYDE split variable. Classification never uses
// the split rasters, so ingest can discard the grid after this sum.
export function sumPositiveGridValues(grid) {
  let total = 0
  for (const value of grid.values) {
    if (value > 0) total += value
  }
  return total
}
