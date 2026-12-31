// p3k14c ships mixed-encoding text: most fields are ASCII, some references carry real
// UTF-8 bytes, and some carry Latin-1 ("Quartär" reached readers as damaged text when
// a UTF-8-only decode replaced the Latin-1 byte with the replacement character). The
// repair: read the stream as Latin-1 — byte-preserving — then re-decode each field as
// UTF-8 exactly when its bytes form valid UTF-8. Genuine UTF-8 comes back intact,
// genuine Latin-1 stays as decoded, and nothing is ever replaced with U+FFFD.

const REPLACEMENT_CHARACTER = String.fromCharCode(0xfffd)

function hasHighBytes(text) {
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) > 127) return true
  }
  return false
}

export function decodeMaybeUtf8(latin1Text) {
  if (typeof latin1Text !== 'string' || !hasHighBytes(latin1Text)) return latin1Text
  const bytes = Buffer.from(latin1Text, 'latin1')
  const utf8 = bytes.toString('utf8')
  return utf8.includes(REPLACEMENT_CHARACTER) ? latin1Text : utf8
}
