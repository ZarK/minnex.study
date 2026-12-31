// Keys for the names a book prints (pure, no I/O).
//
// A key is the label in lower case with every run of characters that are not letters, marks or digits made
// one hyphen. Letters of every script are kept as they are, so a name in Chinese, Greek or Arabic has a key of
// its own: an ASCII-only slug would make every such name "name", "name-2" and so on.

/** The key a label gives before it is made unique: "d’Artagnan" is "d-artagnan", "劉備" is "劉備". */
export function nameKeyOf(label) {
  const key = String(label).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/gu, '')
  return key || 'name'
}

/** A key for a label that no key in `taken` has yet; the key is added to `taken`. */
export function uniqueNameKey(label, taken) {
  const base = nameKeyOf(label)
  let key = base
  for (let n = 2; taken.has(key); n += 1) key = `${base}-${n}`
  taken.add(key)
  return key
}
