// Lightweight tag-scan parsing (no XML library) for the Perseus CTS Odyssey resources:
// the __cts__.xml catalog and the three TEI edition/translation documents. The address
// counts this module derives -- book counts, Greek line counts, translation line-
// milestone counts -- mirror exactly what server/validators.mjs's validatePerseus has
// always checked, so the reading feature's address set can never drift from the scope
// the acquisition validator already counted and pinned.

// Matches an opening tag's attribute string against name="value", independent of
// where the attribute sits among the tag's other attributes.
function attr(attrsString, name) {
  const match = attrsString.match(new RegExp(`\\b${name}="([^"]*)"`))
  return match ? match[1] : null
}

/**
 * Parses the CTS work catalog (__cts__.xml): the work URN and every edition/
 * translation it declares, with label/description/language.
 *
 * @param {string} xml
 * @returns {{ workUrn: string|null, editions: Array<{ urn: string|null, kind: 'edition'|'translation', label: string|null, description: string, language: string|null }> }}
 */
export function parseCtsCatalog(xml) {
  const workMatch = xml.match(/<ti:work\b[^>]*>/)
  const workUrn = workMatch ? attr(workMatch[0], 'urn') : null

  const editions = []
  const pattern = /<ti:(edition|translation)\b([^>]*)>([\s\S]*?)<\/ti:\1>/g
  let match
  while ((match = pattern.exec(xml))) {
    const [, kind, attrsString, body] = match
    const urn = attr(attrsString, 'urn')
    const language = attr(attrsString, 'xml:lang')
    const labelMatch = body.match(/<ti:label\b[^>]*>([\s\S]*?)<\/ti:label>/)
    const label = labelMatch ? labelMatch[1].replace(/\s+/g, ' ').trim() : null
    const descriptionMatch = body.match(/<ti:description\b[^>]*>([\s\S]*?)<\/ti:description>/)
    const description = descriptionMatch ? descriptionMatch[1].replace(/\s+/g, ' ').trim() : ''
    editions.push({ urn, kind, label, description, language })
  }

  return { workUrn, editions }
}

/**
 * Parses one Perseus TEI edition/translation document into its reading units.
 * The Greek edition (<div type="edition">) yields one 'line' unit per <l n=...>
 * element. The Murray/Butler translations (<div type="translation">) yield one
 * 'card' unit per <div subtype="card" n=...> element, carrying interior
 * <milestone unit="line" n=.../> anchors (matched attribute-order-agnostically)
 * and any <placeName>/<term> entities found in the card's reading text.
 *
 * @param {string} xml
 * @returns {{ editionUrn: string|null, kind: 'edition'|'translation'|null, books: Array<{ book: string|null, units: Array<{ unit: 'line'|'card', n: number|null, startLine: number|null, endLine: number|null, text: string, anchors: Array<{ line: number }>, entities: Array<{ key: string|null, label: string, start: number, end: number }> }> }> }}
 */
export function parsePerseusEdition(xml) {
  const bodyIndex = xml.indexOf('<body>')
  const body = (bodyIndex >= 0 ? xml.slice(bodyIndex) : xml).replace(/<!--[\s\S]*?-->/g, '')

  const rootMatch = body.match(/<div\b([^>]*)>/)
  const rootAttrs = rootMatch ? rootMatch[1] : ''
  const rootKind = /\btype="edition"/.test(rootAttrs) ? 'edition' : /\btype="translation"/.test(rootAttrs) ? 'translation' : null
  const editionUrn = rootMatch ? attr(rootAttrs, 'n') : null

  const bookDivs = findMarkedDivs(body, 'book')
  const books = bookDivs.map((bookDiv, index) => {
    const bookId = attr(bookDiv.attrs, 'n')
    const end = index + 1 < bookDivs.length ? bookDivs[index + 1].index : body.length
    const content = body.slice(bookDiv.tagEnd, end)
    const units = rootKind === 'edition' ? parseLineUnits(content) : parseCardUnits(content)
    return { book: bookId, units }
  })

  return { editionUrn, kind: rootKind, books }
}

/** Total 'line' units across every book of a parsed edition (Greek: one per verse line). */
export function perseusLineCount(edition) {
  return edition.books.reduce((total, book) => total + book.units.filter((unit) => unit.unit === 'line').length, 0)
}

/** Total 'card' units across every book of a parsed translation. */
export function perseusCardCount(edition) {
  return edition.books.reduce((total, book) => total + book.units.filter((unit) => unit.unit === 'card').length, 0)
}

/** Number of books a parsed edition/translation declares. */
export function perseusBookCount(edition) {
  return edition.books.length
}

/** Total interior <milestone unit="line"> anchors across every card of a parsed translation. */
export function perseusLineMilestoneCount(edition) {
  return edition.books.reduce(
    (total, book) => total + book.units.reduce((sum, unit) => sum + unit.anchors.length, 0),
    0,
  )
}

// Finds every <div ...subtype="X"...> (or the rarer type="X") opening tag, in document
// order, matching server/validators.mjs's own book-counting predicate exactly so the
// two never disagree about what counts as a book/card division.
function findMarkedDivs(text, subtype) {
  const pattern = /<div\b([^>]*)>/g
  const predicate = new RegExp(`\\b(?:subtype|type)="${subtype}"`)
  const result = []
  let match
  while ((match = pattern.exec(text))) {
    if (predicate.test(match[1])) {
      result.push({ index: match.index, tagEnd: pattern.lastIndex, attrs: match[1] })
    }
  }
  return result
}

function parseLineUnits(bookContent) {
  const units = []
  const pattern = /<l\b([^>]*)>([\s\S]*?)<\/l>/g
  let match
  while ((match = pattern.exec(bookContent))) {
    const n = attr(match[1], 'n')
    const lineNumber = n !== null ? Number(n) : null
    const { text, entities } = tokenizePerseusMarkup(match[2])
    units.push({ unit: 'line', n: lineNumber, startLine: lineNumber, endLine: lineNumber, text, anchors: [], entities })
  }
  return units
}

function parseCardUnits(bookContent) {
  const cardDivs = findMarkedDivs(bookContent, 'card')
  const units = []
  for (let index = 0; index < cardDivs.length; index += 1) {
    const cardDiv = cardDivs[index]
    const n = attr(cardDiv.attrs, 'n')
    const startLine = n !== null ? Number(n) : null
    const end = index + 1 < cardDivs.length ? cardDivs[index + 1].index : bookContent.length
    const content = bookContent.slice(cardDiv.tagEnd, end)
    const { text, anchors, entities } = tokenizePerseusMarkup(content)

    const nextStartLine = index + 1 < cardDivs.length ? Number(attr(cardDivs[index + 1].attrs, 'n')) : null
    const maxAnchorLine = anchors.reduce((max, anchor) => Math.max(max, anchor.line), startLine ?? 0)
    const endLine = Number.isFinite(nextStartLine) ? nextStartLine - 1 : maxAnchorLine

    units.push({ unit: 'card', n: startLine, startLine, endLine, text, anchors, entities })
  }
  return units
}

// Sequentially walks a fragment of TEI body markup, producing plain reading text plus
// the interior <milestone unit="line"> anchors and <placeName>/<term> entities found
// along the way, with entity start/end offsets measured against the final,
// whitespace-collapsed text. <note>...</note> apparatus is dropped entirely.
function tokenizePerseusMarkup(rawXml) {
  const tagPattern = /<(\/)?([A-Za-z][\w:.-]*)([^>]*)>/g
  let output = ''
  const anchors = []
  const entities = []
  const openEntities = []
  let lastIndex = 0
  let match
  // A line milestone falls between words; Murray's translation often leaves out the space
  // around it ("upon the sea,<milestone/>seeking"). The words on either side are kept apart
  // with one space, unless an em dash joins them ("perished—fools").
  let lineBreakPending = false
  const separateWordsAtLine = (next) => {
    if (!lineBreakPending) return
    lineBreakPending = false
    if (output.length > 0 && !/[\s—–]$/u.test(output) && /^[\p{L}\p{N}“‘'"]/u.test(next)) output += ' '
  }

  const appendText = (chunk) => {
    const collapsed = chunk.replace(/\s+/g, ' ')
    if (collapsed === '') return
    separateWordsAtLine(collapsed)
    if (collapsed === ' ') {
      if (output.length > 0 && !output.endsWith(' ')) output += ' '
      return
    }
    if (output.endsWith(' ') && collapsed.startsWith(' ')) {
      output += collapsed.slice(1)
    } else {
      output += collapsed
    }
  }

  while ((match = tagPattern.exec(rawXml))) {
    appendText(rawXml.slice(lastIndex, match.index))
    lastIndex = tagPattern.lastIndex

    const closing = Boolean(match[1])
    const tagName = match[2].toLowerCase()
    let attrsRaw = match[3]
    let selfClosing = false
    if (/\/\s*$/.test(attrsRaw)) {
      selfClosing = true
      attrsRaw = attrsRaw.replace(/\/\s*$/, '')
    }

    if (tagName === 'note') {
      if (!closing && !selfClosing) {
        const closeIndex = rawXml.indexOf('</note>', lastIndex)
        if (closeIndex >= 0) {
          lastIndex = closeIndex + '</note>'.length
          tagPattern.lastIndex = lastIndex
        }
      }
      continue
    }

    if (tagName === 'milestone') {
      if (/\bunit="line"/.test(attrsRaw)) {
        const n = attr(attrsRaw, 'n')
        if (n !== null) anchors.push({ line: Number(n) })
        lineBreakPending = true
      }
      continue
    }

    if (tagName === 'placename' || tagName === 'term') {
      if (closing) {
        const open = openEntities.pop()
        if (open) {
          entities.push({ key: open.key, label: output.slice(open.textStart), start: open.textStart, end: output.length })
        }
        continue
      }
      if (selfClosing) continue
      const key = attr(attrsRaw, 'key') ?? attr(attrsRaw, 'xml:lang') ?? null
      // A name right after a line milestone starts after the space that separates it.
      separateWordsAtLine(rawXml.slice(lastIndex, lastIndex + 1))
      openEntities.push({ key, textStart: output.length })
      continue
    }

    // Any other tag (p, lb, pb, head, hi, ...) contributes no markup of its own;
    // the text flowing around/through it is kept.
  }
  appendText(rawXml.slice(lastIndex))

  const leadingSpace = output.length - output.trimStart().length
  const text = output.trim()
  const shift = (offset) => Math.min(Math.max(offset - leadingSpace, 0), text.length)
  const shiftedEntities = entities.map((entity) => ({ ...entity, start: shift(entity.start), end: shift(entity.end) }))

  return { text, anchors, entities: shiftedEntities }
}
