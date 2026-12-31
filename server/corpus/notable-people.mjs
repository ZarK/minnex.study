// The notable people a book names that the Lineage records do not hold, from Wikidata (CC0): who they
// were in one line, when they lived, and the pages that say more. Built by scripts/data/link-notable-people.mjs
// from the names the books print; nothing here is read for a person no book links to.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const NOTABLE_PEOPLE_SOURCE = Object.freeze({ id: 'wikidata', label: 'Wikidata', rights: 'CC0', url: 'https://www.wikidata.org/' })

let people = {}
try {
  const file = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'notable-people.json'), 'utf8'))
  if (file.format === 'memex.notable-people/1' && file.people && typeof file.people === 'object') people = file.people
} catch {
  // No file yet: no book person has one.
}

/** What Wikidata says of one person, with the pages to read more; null when no book links to them. */
export function notablePerson(qid) {
  const person = people[qid]
  if (!person) return null
  return {
    label: person.label,
    ...(person.description ? { description: person.description } : {}),
    ...(person.born !== undefined ? { born: { year: person.born } } : {}),
    ...(person.died !== undefined ? { died: { year: person.died } } : {}),
    wikidata: `https://www.wikidata.org/wiki/${qid}`,
    ...(person.enwiki ? { wikipedia: `https://en.wikipedia.org/wiki/${encodeURIComponent(person.enwiki.replace(/ /gu, '_'))}` } : {}),
  }
}
