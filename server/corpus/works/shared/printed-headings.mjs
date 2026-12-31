// Reading helpers for books whose divisions are named, not numbered: the path of a division is
// its printed name in small Latin letters.

/** "The Death of Fraech" as the path segment "the-death-of-fraech". */
export function headingPath(title) {
  return title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '')
}
