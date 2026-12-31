import { StringDecoder } from 'node:string_decoder'

// `encoding` defaults to UTF-8; a mixed-encoding source (p3k14c) reads as 'latin1' —
// byte-preserving — and repairs per field with decodeMaybeUtf8 (text-encoding.mjs).
export async function* streamCsvObjects(readable, { encoding = 'utf8' } = {}) {
  const decoder = new StringDecoder(encoding)
  let headers = null
  let fields = []
  let field = ''
  let inQuotes = false
  let afterQuote = false
  let skipLineFeed = false
  let logicalRow = 0

  const emitRow = function* () {
    fields.push(field)
    field = ''
    logicalRow += 1
    if (headers === null) {
      headers = fields.map((value, index) => index === 0 ? value.replace(/^\uFEFF/, '') : value)
      if (headers.length === 0 || headers.some((header) => header === '')) throw new Error('CSV_HEADER_INVALID')
      if (new Set(headers).size !== headers.length) throw new Error('CSV_HEADER_DUPLICATE')
    } else if (!(fields.length === 1 && fields[0] === '')) {
      if (fields.length !== headers.length) throw new Error(`CSV_FIELD_COUNT_MISMATCH:row=${logicalRow}:expected=${headers.length}:actual=${fields.length}`)
      yield Object.fromEntries(headers.map((header, index) => [header, fields[index]]))
    }
    fields = []
  }

  const consume = function* (text) {
    for (let index = 0; index < text.length; index += 1) {
      const character = text[index]
      if (skipLineFeed) {
        skipLineFeed = false
        if (character === '\n') continue
      }

      if (inQuotes) {
        if (character === '"') {
          inQuotes = false
          afterQuote = true
        } else {
          field += character
        }
        continue
      }

      if (afterQuote) {
        if (character === '"') {
          field += '"'
          inQuotes = true
          afterQuote = false
          continue
        }
        afterQuote = false
        if (character === ',') {
          fields.push(field)
          field = ''
          continue
        }
        if (character === '\r' || character === '\n') {
          if (character === '\r') skipLineFeed = true
          yield* emitRow()
          continue
        }
        throw new Error(`CSV_CHARACTER_AFTER_QUOTE_INVALID:row=${logicalRow + 1}`)
      }

      if (character === '"') {
        if (field !== '') throw new Error(`CSV_QUOTE_POSITION_INVALID:row=${logicalRow + 1}`)
        inQuotes = true
      } else if (character === ',') {
        fields.push(field)
        field = ''
      } else if (character === '\r' || character === '\n') {
        if (character === '\r') skipLineFeed = true
        yield* emitRow()
      } else {
        field += character
      }
    }
  }

  for await (const chunk of readable) yield* consume(decoder.write(chunk))
  const tail = decoder.end()
  if (tail) yield* consume(tail)
  if (inQuotes) throw new Error('CSV_UNTERMINATED_QUOTE')
  if (afterQuote || field !== '' || fields.length > 0) yield* emitRow()
  if (headers === null) throw new Error('CSV_EMPTY')
}
