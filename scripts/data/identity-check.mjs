// The second check of an identity: a model reads the book's own excerpts and says whether they speak of
// one historical person. Shared by the build steps that link a book's people to Lineage or Wikidata.
// Answers are cached by a hash of the question, so a rerun costs nothing, and the calls go one at a time.

import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'

import { answerField } from './memex-node-chat.mjs'
import { excerptsOf } from './work-text.mjs'

const years = (born, died) => `${born ?? '?'}–${died ?? '?'}`

/**
 * @param {{ chat: Function, socket: string, model: string, cache: object, cachePath: string, units: string[], setting: { startYear: number, endYear: number }, country?: string }} context
 * @returns {(person: { label: string, matchNames: string[] }, record: { label: string, born?: number | null, died?: number | null, held: string }, options?: { each?: boolean }) => Promise<string | null>}
 *   'yes', 'no', 'unsure', or null with no excerpt or answer. With `each`, every excerpt is asked on its own
 *   and the answer is yes only when all of them are: a bare first name can mean several people in one book.
 */
export function sameCheck({ chat, socket, model, cache, cachePath, units, setting, country }) {
  const where = [country, `${setting.startYear}–${setting.endYear}`].filter(Boolean).join(', ')
  async function ask(person, record, excerpts) {
    const question = [
      `A name taken from a public-domain book set in ${where}, and a record of a historical person with that name. Decide whether the excerpts speak of that very person.`,
      `Name in the book: ${person.label}`,
      `Record: ${record.label}, ${years(record.born, record.died)}; ${record.held}`,
      ...excerpts.map((excerpt, index) => `Excerpt ${index + 1}: ${excerpt}`),
      'Answer with JSON only: {"same": "yes" | "no" | "unsure"}. Answer yes only when the excerpts show the book means that very historical person, in the country and years of the record; answer no when it is a fictional character, another person of the same name, or something else.',
    ].join('\n')
    const key = createHash('sha256').update(`${model}\n${question}`).digest('hex')
    if (!cache[key]) {
      cache[key] = await chat(socket, { model, messages: [{ role: 'user', content: question }], maxTokens: 60 })
      writeFileSync(cachePath, JSON.stringify(cache))
    }
    return answerField(cache[key], 'same', ['yes', 'no', 'unsure'])
  }
  return async (person, record, { each = false } = {}) => {
    const excerpts = excerptsOf(units, person.matchNames)
    if (excerpts.length === 0) return null
    if (!each) return ask(person, record, excerpts)
    for (const excerpt of excerpts) {
      const answer = await ask(person, record, [excerpt])
      if (answer !== 'yes') return answer ?? 'unsure'
    }
    return 'yes'
  }
}
