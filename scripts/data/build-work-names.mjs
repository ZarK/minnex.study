#!/usr/bin/env node
// Builds the names pack of one Work (format minnex.work-names/3) from its installed text, in any language:
//
//   node scripts/data/build-work-names.mjs <workId> --packs <installed packs folder>
//     --url <model backend url> --model <id> --cache <folder>
//     [--apps <Node apps folder>] [--check-model <id>] [--out <folder>]
//     [--wikidata-cache <file>] [--concurrency <N>] [--batch-size <N>]
//     [--gpu-lock <folder>] [--setting <from>:<to>] [--api <Study url> --cookie <file>]
//     [--no-wikidata] [--no-relations] [--no-pin]
//
// 1. Reading. A model reads the non-paratext narrative text passage by passage (skipping paratext divisions and
//    unit.footnotes), directly over OpenAI-compatible HTTP or through a running Minnex/Memex Node (--apps), and
//    lists every name of a person, place, event or group the passage prints, with its kind and the fullest name
//    the book uses for the same one. In a script with capital letters the capital-letter miner
//    (server/corpus/name-mining.mjs) is a second source: a name it finds three times that neither the reading nor
//    the rejected/dropped forms list is shown to the model with excerpts (effort: 'low').
// 2. Entries. Forms the passages call by one fullest name are one entry (server/corpus/name-reading.mjs). Where the
//    passages disagree on the kind, and for every place, event and group, the model reads excerpts from all over
//    the book and decides; a title on its own, a ship, an animal or an era name is no entry. So is a person of
//    one-word forms only, or one a passage gave another kind ("horse"). The forms of
//    people are sorted for titles standing alone, and the other forms for common words and pieces of titles;
//    each one sorted out is judged on excerpts. A form printed before other people's names is a title, and its
//    plural ("Honourables") no group. A given name printed alone that the book gives to more than one person
//    is held apart from the full name it begins.
// 3. Identities and places. Each person is looked up in Wikidata, and each place in Wikidata and the installed
//    world map (with --api), in the edition's language and the original language. Wikidata P31 classes classify
//    each place into spatialRole ('site'|'river'|'sea'|'region'|'country'|'island') with approximate: true when
//    spatialRole !== 'site'.
// 4. Quality. Another model call, with the --check-model, reads three non-paratext chapters (start, middle, end) and
//    lists every person and place in them without seeing the pack. The pack must hold 90% of the names of that
//    reading the work prints three or more times, and 95% of its entries in those chapters must be right in kind
//    and in identity or location, as the check model judges them on excerpts, thinking a little first. Below that
//    the build fails and writes nothing to the repository.
// 5. Person–Place Relations (--relations, on by default for v3; disable with --no-relations). For each
//    (person, place, unit) co-occurrence in non-paratext narrative units, extracts minimal sentence(s) in memory
//    and asks the local LLM (batched and disk-cached per pair) to classify located-at / travels-to / origin-of /
//    mentioned-with with confidence and sentence index — storing ZERO raw prose quotes in the output pack.
//
// The model runs on this computer's graphics card; with --gpu-lock the build takes that lock folder (waiting while
// another job holds it) and gives it back when it ends. Every model and Wikidata answer is kept in the cache
// folder, so a build stopped anywhere resumes at the passage it reached. The time of each stage is printed and
// added to <cache>/<workId>/timing.json. A pack that passes is written to --out (defaulting to
// reviewed-sources/work-names/); when written to reviewed-sources/work-names/, every pack is pinned again for the
// catalog (server/corpus/work-name-pins.mjs) unless --no-pin is given.

import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { notNamesAround } from '../../server/corpus/name-forms.mjs'
import { NAME_KINDS, cleanForm, formsWithoutLeadingWords, kindInReply, kindReplyIsRead, questionKey, replyObject, spread, unitChapter } from '../../server/corpus/name-reading.mjs'
import { formIsPrinted, timesFormIsPrinted, timesFormIsPrintedOutside } from '../../server/corpus/prose-names.mjs'
import { NAME_PACK_THRESHOLDS } from '../../server/corpus/work-names.mjs'
import { RETRY_ROOMS } from './build-cache.mjs'
import {
  classifyRelationsWithLlm,
  extractCoOccurrences,
  extractContextualRelationsWithLlm,
  isParatextDivision,
} from './enrich-work-relations.mjs'
import { answerField } from './memex-node-chat.mjs'
import { isApproximateRole, spatialRoleOfItem } from './wikidata-names.mjs'
import { excerptsOf } from './work-text.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const load = (path) => import(pathToFileURL(join(root, path)))

/**
 * Narrative (non-paratext) divisions of a parsed book: skips Prefaces, Introductions, Forewords,
 * and divisions marked `paratext: true` during entity mining, attestation, and quality chapter selection.
 */
export function narrativeBooksOf(books) {
  const filtered = books.filter((book) => !isParatextDivision(book))
  return filtered.length > 0 ? filtered : books
}

/**
 * Every form the capital-letter miner must NOT resurrect: both active entry forms AND all rejected,
 * dropped, or `notNames` forms from earlier stages (plus their article-stripped variants so rejecting
 * "the Princess" or "the Duke" also blocks bare "Princess" / "Duke", preventing rejected demonyms or
 * standalone titles from being re-added as people).
 */
export function blockedMinerForms(entries) {
  const blocked = new Set()
  const addRejected = (form) => {
    if (!form) return
    for (const candidate of formsWithoutLeadingWords(form)) blocked.add(candidate)
  }
  for (const entry of entries) {
    const kept = NAME_KINDS.includes(entry.kind)
    for (const form of entry.forms ?? []) {
      if (kept) blocked.add(form)
      else addRejected(form)
    }
    for (const form of entry.dropped ?? []) addRejected(form)
    for (const form of entry.notNames ?? []) addRejected(form)
    if (!kept && entry.label) addRejected(entry.label)
  }
  return blocked
}

/** Classifies a world-map search hit into a v3 `spatialRole`. */
export function mapPlaceSpatialRole(entryOnMap) {
  const key = String(entryOnMap?.key ?? '')
  const detail = String(entryOnMap?.detail ?? '')
  if (/^country:/u.test(key) || /^Country\b/iu.test(detail)) return 'country'
  if (/^region:/u.test(key) || /^Region\b/iu.test(detail)) return 'region'
  if (/^River\b/iu.test(detail)) return 'river'
  if (/^(?:Sea|Ocean|Lake)\b/iu.test(detail)) return 'sea'
  if (/^Island\b/iu.test(detail)) return 'island'
  return 'site'
}

/** Normalizes a base URL for an OpenAI-compatible `/v1/chat/completions` endpoint. */
export function normalizeOpenAiChatUrl(baseUrl) {
  const clean = String(baseUrl ?? '').trim().replace(/\/+$/u, '')
  if (!clean) throw new Error('OpenAI-compatible --url is empty.')
  if (/\/chat\/completions$/u.test(clean)) return clean
  if (/\/v1$/u.test(clean)) return `${clean}/chat/completions`
  return `${clean}/v1/chat/completions`
}

const DEFAULT_RETRY_DELAYS_MS = Object.freeze([2000, 5000, 10_000, 20_000, 30_000, 45_000, 60_000, 60_000])

/**
 * Sends a single chat completion request directly to an OpenAI-compatible HTTP endpoint
 * with `AbortController` timeout and exponential backoff retries on network errors, 429, or 5xx.
 */
export async function openAiChatRequest(
  baseUrl,
  {
    model,
    messages,
    maxTokens,
    effort = 'none',
    enableThinking = null,
    timeoutMs = 10 * 60_000,
    maxRetries = 8,
    retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
    fetchImpl = fetch,
    sleepImpl = (ms) => new Promise((done) => setTimeout(done, ms)),
  } = {},
) {
  const endpoint = normalizeOpenAiChatUrl(baseUrl)
  // Keep `enable_thinking: false` explicit when `effort === 'none'` so Gemma 4 on llama.cpp/vLLM
  // never accidentally enters thinking loops; when `enableThinking === false` is explicitly set
  // (the default when `--enable-thinking` is omitted), also downgrade `reasoning_effort` to `'none'`
  // because SGLang and TensorFold let `reasoning_effort: "low"` override `enable_thinking: false`.
  const effectiveEffort = enableThinking === false ? 'none' : effort
  const thinkingKwargs = typeof enableThinking === 'boolean'
    ? { chat_template_kwargs: { enable_thinking: enableThinking } }
    : effectiveEffort === 'none'
      ? { chat_template_kwargs: { enable_thinking: false } }
      : {}
  const payload = {
    model,
    messages,
    temperature: 0,
    max_tokens: maxTokens,
    ...(effectiveEffort ? { reasoning_effort: effectiveEffort } : {}),
    ...thinkingKwargs,
  }
  const bodyText = JSON.stringify(payload)
  let lastError = null
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController()
    const timer = timeoutMs > 0
      ? setTimeout(() => controller.abort(new Error(`OpenAI chat request timed out after ${timeoutMs} ms`)), timeoutMs)
      : null
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: bodyText,
        signal: controller.signal,
      })
      if (response.status === 429 || response.status >= 500) {
        const text = (await response.text().catch(() => '')).slice(0, 300)
        lastError = new Error(`OpenAI chat answered ${response.status}: ${text}`)
        if (attempt < maxRetries) {
          const retryAfterSec = Number(response.headers?.get?.('retry-after'))
          const fallbackDelay = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] ?? 2000
          const delayMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(retryAfterSec * 1000, 60_000)
            : fallbackDelay
          await sleepImpl(delayMs)
          continue
        }
        throw lastError
      }
      if (!response.ok) {
        const text = (await response.text().catch(() => '')).slice(0, 300)
        const error = new Error(`OpenAI chat answered ${response.status}: ${text}`)
        error.nonRetryable = true
        throw error
      }
      const raw = await response.text()
      let parsed
      try {
        parsed = JSON.parse(raw)
      } catch (parseError) {
        lastError = new Error(`OpenAI chat returned invalid JSON: ${parseError.message}`)
        if (attempt < maxRetries) {
          const delayMs = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] ?? 2000
          await sleepImpl(delayMs)
          continue
        }
        throw lastError
      }
      const rawContent = parsed?.choices?.[0]?.message?.content ?? ''
      return /<(?:think|thought)>/iu.test(rawContent)
        ? rawContent.replace(/<(?:think|thought)>[\s\S]*?<\/(?:think|thought)>/giu, '').trim()
        : rawContent
    } catch (error) {
      if (error?.nonRetryable || attempt >= maxRetries) throw error
      lastError = error
      const delayMs = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] ?? 2000
      await sleepImpl(delayMs)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
  throw lastError ?? new Error('OpenAI chat request failed.')
}

/**
 * Maps `items` through async `fn(item, index)` with at most `concurrency` in flight at once,
 * preserving exact input order in the returned array.
 */
export async function mapWithConcurrency(items, concurrency, fn) {
  const list = Array.from(items)
  const results = new Array(list.length)
  if (list.length === 0) return results
  const limit = Math.max(1, Math.min(Math.floor(Number(concurrency) || 1), list.length))
  let nextIndex = 0
  let failed = false
  await Promise.all(Array.from({ length: limit }, async () => {
    while (!failed && nextIndex < list.length) {
      const current = nextIndex
      nextIndex += 1
      try {
        results[current] = await fn(list[current], current)
      } catch (error) {
        failed = true
        throw error
      }
    }
  }))
  return results
}

/**
 * Fallback historical settings for early `myths-and-sagas` works whose catalog entries omit `shelf`.
 * Keeps standalone and batch builds working cleanly without requiring manual `--setting` overrides.
 */
export const FALLBACK_WORK_SETTINGS = Object.freeze({
  'volsunga-saga': Object.freeze({ startYear: 400, endYear: 550, setting: 'Scandinavia and the Rhine' }),
  'heimskringla': Object.freeze({ startYear: 800, endYear: 1177, setting: 'Norway and the Norse world' }),
  'orkneyinga-saga': Object.freeze({ startYear: 875, endYear: 1200, setting: 'Orkney, Scotland and Norway' }),
})

/** Resolves a work's `{ setting: { startYear, endYear }, settingPlace }` from `--setting`, catalog `shelf`, or fallback table. */
export function resolveWorkSetting(workId, { catalogEntry = null, settingOption = null } = {}) {
  if (settingOption !== null && settingOption !== undefined && String(settingOption).trim() !== '') {
    const given = String(settingOption).split(':').map(Number)
    if (given.length === 2 && given.every(Number.isInteger) && given[0] <= given[1]) {
      return {
        setting: { startYear: given[0], endYear: given[1] },
        settingPlace: catalogEntry?.shelf?.setting ?? FALLBACK_WORK_SETTINGS[workId]?.setting ?? null,
      }
    }
    throw new Error(`Invalid --setting "${settingOption}" for ${workId}; expected <from>:<to> integer years with from <= to.`)
  }
  if (Number.isInteger(catalogEntry?.shelf?.startYear) && Number.isInteger(catalogEntry?.shelf?.endYear)) {
    return {
      setting: { startYear: catalogEntry.shelf.startYear, endYear: catalogEntry.shelf.endYear },
      settingPlace: catalogEntry.shelf.setting ?? null,
    }
  }
  const fallback = FALLBACK_WORK_SETTINGS[workId]
  if (fallback) {
    return {
      setting: { startYear: fallback.startYear, endYear: fallback.endYear },
      settingPlace: fallback.setting ?? null,
    }
  }
  throw new Error(`${workId} has no shelf setting in the resource catalog; pass --setting <from>:<to>.`)
}

/**
 * Whether a spaced-script person form is a possessive or relational kinship/patronymic description
 * rather than a personal name ("Leto’s son", "Aeetes’ son", "Paaker’s father", "son of Aeson",
 * "Minyan son of Athamas"). Preserves elided surnames like "O'Brien" or "d'Artagnan".
 */
const POSSESSIVE_IN_FORM_RE = /(?:[\p{L}\p{M}]['’]s(?=\s|$)|s['’](?=\s|$))/u
const RELATIONAL_KINSHIP_RE = /(?:^|[\s,(])(?:son|sons|daughter|daughters|father|mother|wife|widow|husband|brother|sister|uncle|aunt|child|children|sønn|sønner|datter|døtre|far|mor|kone|hustru|bror|søster|hijo|hija|padre|madre|esposa|fils|fille|père|mère|femme|sohn|tochter|vater|mutter|frau)\s+(?:of|av|af|de|del|des|du|von|zu)\b/iu
const WORD_CHAR_RE = /[\p{L}\p{N}\p{M}]/u

export function isPossessiveOrRelationalPersonForm(form) {
  const text = String(form ?? '').trim()
  if (!text || !text.includes(' ')) return false
  return POSSESSIVE_IN_FORM_RE.test(text) || RELATIONAL_KINSHIP_RE.test(text)
}

const BARE_POSSESSIVE_KINSHIP_RE = /^.+?(?:[\p{L}\p{M}]['’]s|s['’])\s+(?:(?:[\p{Ll}-]+\s+){0,2})?(?:son|sons|daughter|daughters|father|mother|wife|widow|husband|brother|brothers|sister|sisters|uncle|aunt|child|children|self|scion|heir|offspring|seed|sire|bride|babe|boy|girl|maid|maiden|king|queen|prince|princess|lord|lady|sønn|sønner|datter|døtre|far|mor|kone|hustru|bror|søster|hijo|hija|padre|madre|esposa|fils|fille|père|mère|femme|sohn|tochter|vater|mutter|frau)$/iu
const LEADING_RELATIONAL_KINSHIP_RE = /^(?:(?:the|a|an)\s+)?(?:son|sons|daughter|daughters|father|mother|wife|widow|husband|brother|brothers|sister|sisters|uncle|aunt|child|children|sønn|sønner|datter|døtre|far|mor|kone|hustru|bror|søster|hijo|hija|padre|madre|esposa|fils|fille|père|mère|femme|sohn|tochter|vater|mutter|frau)\s+(?:of|av|af|de|del|des|du|von|zu)\s+\S/iu

/**
 * Whether a spaced-script person form is purely a possessive or leading relational kinship
 * description with no personal name of its own ("Achilles' son", "Tydeus' son", "Arjuna's son",
 * "Virata's daughter", "Lemminkainen’s mother", "Cronos' Son", "Achilles' self", "son of Aeson").
 * Preserves full names that include a patronymic ("Owain the son of Urien") and elided surnames ("O'Brien").
 */
export function isBareKinshipOrPossessivePersonDescription(form) {
  const text = String(form ?? '').trim()
  if (!text || !text.includes(' ')) return false
  return BARE_POSSESSIVE_KINSHIP_RE.test(text) || LEADING_RELATIONAL_KINSHIP_RE.test(text)
}

const BARE_POSSESSIVE_GENERIC_PLACE_RE = /^.+?(?:[\p{L}\p{M}]['’]s|s['’])\s+(?:(?:[\p{Ll}-]+\s+){0,2})?(?:house|houses|hut|huts|home|hall|court|palace|tomb|grave|tent|camp|room|chamber|door|gate|garden|yard|quarters|lodging|dwelling|residence|estate|seat|self)$/iu

/**
 * Whether a spaced-script place/reference form is a possessive generic dwelling or structure
 * description ("Dooty’s house", "Achilles' tomb", "Arthur’s Court", "Caesar's camp") rather than
 * a proper named landmark (preserves "St. Paul's Cathedral", "St. Mary's Abbey", "King's College").
 */
export function isBarePossessiveGenericPlaceDescription(form) {
  const text = String(form ?? '').trim()
  if (!text || !text.includes(' ')) return false
  return BARE_POSSESSIVE_GENERIC_PLACE_RE.test(text)
}

const STANDALONE_TITLE_WORDS = Object.freeze(new Set([
  'king', 'queen', 'duke', 'duchess', 'archduke', 'archduchess', 'emperor', 'empress',
  'prince', 'princess', 'dauphin', 'infante', 'infanta', 'monarch', 'sovereign', 'regent', 'viceroy',
  'tsar', 'czar', 'tsarina', 'czarina', 'tsarevitch', 'czarevitch',
  'sultan', 'soldan', 'caliph', 'pharaoh', 'khan', 'khagan', 'shah', 'padishah', 'khedive',
  'pasha', 'vizier', 'emir', 'ameer', 'aga', 'agha', 'bey', 'beg', 'dey', 'sheik', 'sheikh', 'sharif',
  'rajah', 'raja', 'maharajah', 'maharaja', 'nawab', 'lama',
  'hetman', 'ataman', 'koschevoi', 'voivode', 'boyar', 'starosta',
  'sagamore', 'sachem', 'cacique', 'chieftain', 'chief', 'dooty', 'alkali', 'alkaid', 'alcaide', 'alcalde', 'mansa',
  'pope', 'pontiff', 'cardinal', 'patriarch', 'metropolitan', 'bishop', 'archbishop',
  'abbot', 'abbess', 'prior', 'prioress', 'priest', 'monk', 'friar', 'nun', 'hermit', 'pilgrim',
  'prophet', 'apostle', 'virgin', 'madonna',
  'general', 'colonel', 'captain', 'major', 'lieutenant', 'corporal', 'sergeant', 'ensign', 'cornet',
  'admiral', 'commodore', 'marshal', 'constable', 'commander', 'commandant',
  'governor', 'chancellor', 'chamberlain', 'seneschal', 'castellan', 'steward', 'bailiff', 'reeve',
  'sheriff', 'mayor', 'provost', 'alderman', 'burgomaster', 'syndic', 'doge', 'magistrate',
  'consul', 'proconsul', 'praetor', 'tribune', 'senator', 'aedile', 'quaestor', 'centurion', 'legate',
  'lord', 'lady', 'knight', 'dame', 'sire', 'squire', 'esquire', 'chevalier', 'grandee',
  'earl', 'baron', 'baroness', 'count', 'countess', 'marquis', 'marquess', 'marchioness', 'viscount', 'viscountess',
  'laird', 'thane', 'jarl',
  'templar', 'hospitaller', 'crusader', 'paladin',
  'judge', 'justice', 'doctor', 'physician', 'professor', 'counselor', 'counsellor',
  'father', 'mother', 'brother', 'sister', 'uncle', 'aunt', 'tío', 'tía', 'master', 'maister', 'mistress', 'madam', 'madame', 'monsieur', 'signor', 'signora', 'senor', 'señor', 'señora', 'seniora',
]))

const TITLE_MODIFIER_WORDS = Object.freeze(new Set([
  'grand', 'high', 'great', 'chief', 'noble', 'royal', 'holy', 'first', 'prime', 'vice', 'arch',
  'young', 'old', 'good', 'lord', 'lady', 'sir', 'master', 'maister', 'saint', 'st.',
  'lordship', 'highness', 'majesty', 'grace', 'excellency', 'eminence', 'holiness',
]))

const TITLE_ARTICLE_PREFIXES = Object.freeze([
  'the', 'The', 'a', 'an', 'his', 'her', 'my', 'our', 'your', 'this', 'that',
  'el', 'El', 'la', 'La', 'le', 'Le', 'un', 'una', 'une', 'der', 'die',
])

const TERRITORIAL_TITLE_SPLIT_RE = /^(.+?)\s+(?:of|de|del|du|des|von)\s+\S/iu

const BARE_CARDINAL_DIRECTION_RE = /^(?:the\s+)?(?:north|south|east|west|north[- ]?east|north[- ]?west|south[- ]?east|south[- ]?west)$/iu

/**
 * Whether a reference form is a bare compass direction ("East", "West", "the North")
 * that Stage 2/4 policy explicitly excludes when not kept as a named region in the pack.
 */
export function isBareCardinalDirection(form) {
  const text = String(form ?? '').trim()
  if (!text) return false
  return BARE_CARDINAL_DIRECTION_RE.test(text)
}

function isPureTitlePhrase(phrase, titles) {
  const words = String(phrase ?? '').trim().split(/\s+/u).filter(Boolean)
  if (words.length === 0) return false
  let hasCoreTitle = false
  for (const word of words) {
    const lower = word.toLocaleLowerCase()
    if (titles?.has(word) || STANDALONE_TITLE_WORDS.has(lower)) {
      hasCoreTitle = true
      continue
    }
    if (TITLE_MODIFIER_WORDS.has(lower)) continue
    return false
  }
  return hasCoreTitle
}

/**
 * Whether a reference form is a bare standalone title/rank/office with no personal name
 * ("King", "the King", "the Duke", "Princess", "Emir", "the Templar", "Lord Marquis",
 * "Earl of Huntingdon", "the Earl of Salisbury", "Tsarevitch", "Sagamore", "Koschevoi")
 * that Stage 2 policy explicitly excludes: true when Stage 2 excerpt-judging already dropped
 * the form as a standalone title (`droppedTitles`), OR its bare phrase is a verified book title,
 * compound rank/title phrase ("Lord Marquis", "Grand Master"), territorial/order office without
 * a personal name ("Earl of Huntingdon", "the Earl of Salisbury"), or single title word printed
 * in lower case or after an article/determiner ("the Templar", "the Tsarevitch", "a Sagamore").
 */
export function isStandaloneTitleForm(form, { titles = null, droppedTitles = null, fullText = null } = {}) {
  const text = String(form ?? '').trim()
  if (!text) return false
  if (droppedTitles && droppedTitles.size > 0) {
    const candidates = [text, ...formsWithoutLeadingWords(text)]
    for (const candidate of candidates) {
      const lowerCandidate = candidate.toLocaleLowerCase()
      if (droppedTitles.has(lowerCandidate)) return true
    }
  }
  const bare = formsWithoutLeadingWords(text).at(-1)
  if (!bare) return false
  if (!bare.includes(' ')) {
    if (titles?.has(bare)) return true
    const lower = bare.toLocaleLowerCase()
    if (!STANDALONE_TITLE_WORDS.has(lower)) return false
    if (fullText === null || fullText === undefined) return true
    if (text !== bare) return true
    if (timesFormIsPrinted(fullText, lower, 1) >= 1) return true
    return TITLE_ARTICLE_PREFIXES.some((prefix) => timesFormIsPrinted(fullText, `${prefix} ${bare}`, 1) >= 1)
  }
  if (isPureTitlePhrase(bare, titles)) return true
  const territorial = TERRITORIAL_TITLE_SPLIT_RE.exec(bare)
  if (territorial && isPureTitlePhrase(territorial[1], titles)) return true
  return false
}

function escapeRegexText(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

const SENTENCE_OPENER_BEFORE_RE = /(?:^|[\n\r]|[.!?…¡¿—–:])[\s"“”‘’'«»()[\]—–¡¿]*$/u

/**
 * Whether a single-word capitalized form in a cased script is printed in lowercase at least twice
 * in `fullText` while EVERY capitalized printing sits immediately at a sentence, paragraph,
 * dialogue-dash, or inverted-punctuation opener (zero mid-sentence capitalized occurrences) —
 * typical of dialogue interjections, minced oaths, or common words capitalized only at sentence
 * starts. Used to force excerpt-based verification in Stage 2 rather than blindly trusting it.
 */
export function isSentenceStartOnlyLowercaseForm(fullText, form) {
  const text = String(form ?? '').trim()
  if (!text || text.includes(' ') || [...text].length < 2) return false
  const lower = text.toLocaleLowerCase()
  if (lower === text) return false
  if (timesFormIsPrinted(fullText, lower, 2) < 2) return false
  const pattern = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escapeRegexText(text)}(?![\\p{L}\\p{M}\\p{N}])`, 'gu')
  let total = 0
  for (const match of fullText.matchAll(pattern)) {
    total += 1
    const before = fullText.slice(Math.max(0, match.index - 12), match.index)
    if (!SENTENCE_OPENER_BEFORE_RE.test(before)) return false
  }
  return total > 0
}

const CAPITALIZED_ARTICLE_PREFIX_RE = /^(?:The|La|Le|El|Los|Las|Les|Der|Die|Das)\s+(.+)$/u
const CAPITALIZED_ARTICLES = Object.freeze(['The', 'La', 'Le', 'El', 'Los', 'Las', 'Les', 'Der', 'Die', 'Das'])

/**
 * Resolves an existing kept entry in `known` (of the same `kind`) that owns a mined `form`/`full`:
 * checks exact `full` first, then an unambiguous capitalized leading-article variant in either
 * direction (e.g. mined `"Vengeance"` -> existing `"The Vengeance"`, or mined `"The Open Hand"` ->
 * existing `"Open Hand"`), preventing duplicate split entries for article-prefixed sobriquets/names.
 */
export function resolveMinerOwner(form, full, kind, known) {
  const direct = known.get(full)
  if (direct && direct.kind === kind) return direct
  const candidates = new Set()
  for (const probe of [full, form]) {
    if (!probe) continue
    const stripped = CAPITALIZED_ARTICLE_PREFIX_RE.exec(probe)?.[1]?.trim()
    if (stripped) {
      const hit = known.get(stripped)
      if (hit && hit.kind === kind) candidates.add(hit)
    } else {
      for (const article of CAPITALIZED_ARTICLES) {
        const hit = known.get(`${article} ${probe}`)
        if (hit && hit.kind === kind) candidates.add(hit)
      }
    }
  }
  return candidates.size === 1 ? [...candidates][0] : null
}

/**
 * Whether a form sorted out by Stage 2 `notNames()` genuinely contains a kept name and should skip
 * excerpt judging. Only shields bare title/epithet + kept personal name combinations ("Lord Nelson",
 * "Apollo Ecbasius", "曹丞相") in `person` filtering — NEVER derived demonym substrings ("Phrygian"
 * vs "Phrygia", "Achaean" vs "Achaea"), NEVER possessive/patronymic phrases ("Leto’s son",
 * "Aeetes’ son", "Minyan son of Athamas"), and NEVER `place`/`event`/`group` phrases sorted out by
 * `commonWords` (so "Colchian women", "Phrygian", "Hecate’s temple" are always judged on excerpts).
 */
export function formHoldsKeptName(form, keptForms, { unspaced = false, kindGroup = 'person' } = {}) {
  if (kindGroup !== 'person') return false
  if (!unspaced && isPossessiveOrRelationalPersonForm(form)) return false
  for (const other of keptForms) {
    if (!other || other === form || [...other].length < 2) continue
    if (unspaced) {
      if (form.includes(other)) return true
      continue
    }
    const pattern = new RegExp(escapeRegexText(other), 'gu')
    for (const match of form.matchAll(pattern)) {
      const start = match.index
      const end = start + other.length
      const before = start > 0 ? form[start - 1] : ''
      const after = end < form.length ? form[end] : ''
      // Require whole-word boundaries so derived adjectives ("Phrygian" vs "Phrygia") never match.
      if ((before && WORD_CHAR_RE.test(before)) || (after && WORD_CHAR_RE.test(after))) continue
      // Possessive after the kept name ("Leto’s son", "Aeetes’ son") names someone else.
      if (/^['’](?:s(?![\p{L}\p{M}])|\s|$)/u.test(form.slice(end))) continue
      // Prepositional patronymic before the kept name ("son of Tyndareus", "of Athamas").
      if (/(?:^|\s)(?:of|av|af)\s+$/iu.test(form.slice(0, start))) continue
      return true
    }
  }
  return false
}

/**
 * Unified entity-kind definitions shared across Stage 1 (`readingQuestion`), Stage 2 (`kindQuestion`),
 * Stage 4 reference reading (`referenceQuestion`), and Stage 4 correctness checking (`KIND_TEXT` / quality check).
 */
export const KIND_WORDS = [
  '- person: one named individual — real, fictional, or a named deity or mythological being (e.g. Zeus, Apollo, Athena, Poseidon, Demeter, Osiris, Anubis, Ra, Hathor, Seth, Odin, Thor) — called by a name, given name, family name, courtesy name, nickname, or a title or cult epithet joined to a personal or divine name ("Don Alonso", "Lord Nelson", "Emperor Napoleon", "Apollo Ecbasius", "Jasonian Athena").',
  '- place: a named country, region, province, town, village, quarter or landmark complex ("Necropolis", "Acropolis"), river, mountain, sea, island, building or street.',
  '- event: a battle, war, siege, festival or other named happening.',
  '- group: a people, nation, dynasty, kingdom as a power, army, regiment, tribe, clan, family, named caste or priesthood, named mythological collective ("Fates", "Muses", "Titans", "Valkyries", "Thyiades"), religious order or institution.',
].join('\n')

/** Unified Stage 4 `Kind given:` descriptions, aligned with Stage 1/2/4 entity policy. */
export const KIND_TEXT = Object.freeze({
  person: 'a person (one named human individual — real, fictional, or cited/quoted author — an eponymous saint/patron, or a named deity or mythological being such as Zeus, Apollo, Athena, Poseidon, Demeter, Osiris, Anubis, Ra, Hathor, Seth, Odin, Thor, Hisi, Piru — including a personal sobriquet, alias, nom-de-guerre, or childhood name even when formed from an ordinary or abstract noun like "the Open Hand" or "阿斗" when excerpts show it naming or addressing a human character, a person\'s name used in a possessive/genitive for their property, carriage, land, trees, followers, or family, an imperial temple name or posthumous/reign name alone or with a dynasty prefix like "汉景帝", "景帝", "光武帝", "文皇帝", "宣帝", "宋太祖", "宋神宗", "神宗", "宋仁宗", "仁宗", "明成祖", "成祖", "楚怀王", a conferred princess or noblewoman title serving as one individual\'s name like "文成公主" or "长平公主", or a title, rank, empress/consort rank, official post, honorific, or cult epithet joined to a personal, family, or divine name in any word order like "Don Alonso", "Lord Nelson", "Empress Josephine", "曹丞相", "班后", "董贵妃", "冯妃", "班婕妤", "戚夫人", "陈娘娘", "陈太守", "霍将军", "Apollo Ecbasius", "Jasonian Athena"; never an animal, pet, mount, bird/parrot, ship, inanimate object/machine/garment/emblem, ghost/spectre/phantom/apparition/haunting, generic soul/spirit concept, singular or plural exemplar, book/novel/scripture title or name appearing solely inside a work title, or oath/exclamation/dialogue interjection)',
  place: 'a place (a named country, continent/hemisphere like "New World", archipelago or island group including names ending in "group" like "Gilbert group", region, province, estate, regional territorial designation like "the Duchy" or "the Peninsula", town, village, quarter or landmark complex like "Necropolis" or "Acropolis", named mythological or religious realm like "Elysium", "Tartarus", "Valhalla", "Paradise", or "Aalu", established city epithet like "Imperial City" for Rome, river, mountain, sea, island, named building, inn or tavern like "the Goat and Bagpipes", or street)',
  event: 'an event (a named battle, war, siege, festival, games, fair like "Wool Fair", formal assembly like "the Thing", formal duel/contest like "Holmgang", named ceremony/ritual/self-immolation/sacrifice like "Horse-sacrifice", "Agnishtoma", or "the Red Death", or other concrete named happening — never a book/novel/play title named after a battle, a figurative idiom like "curse of Babel", or an artwork/lithograph caption)',
  group: 'a group (a people, nation, dynasty, kingdom as a power, army or named host like "Argive host", named regiment, military unit, or Cossack kuren like "Kanevsky", tribe, clan — including a tribe or clan named in collective descent phrases like "sons of <Clan>" or "children of <People>" — family, named caste or priesthood, named mythological collective or deity pair like "Fates", "Muses", "Titans", "Valkyries", "Thyiades", "Centaurs", "Ashvinis", religious order, named faith/religion/sect like "Christianity" or "Church of the Spirit", or named human institution/company/society — never a geographic island group like "Gilbert group", a language, or a singular demonym/member noun like "Huron", "Tory", or "Royalist")',
})

/** Stage 1 passage-reading prompt. */
export function buildReadingQuestion(passage, { language }) {
  return [
    `Read this passage of a book written in ${language} and list every proper name it prints of a person, place, event or group.`,
    KIND_WORDS,
    'Copy each name exactly as the passage prints it, character for character, without adding or dropping words. List each different printed form; a form printed several times is listed once. For each form, give the fullest name the passage or the book uses for that same person, place, event or group. Do NOT merge a parent’s bare name with a child’s patronymic or epithet ("Tyndareus" stays "Tyndareus", not merged into "Polydeuces").',
    'Leave out: generic monotheistic words for God ("God", "the Lord", "the Almighty", "Providence", "Heaven" — keep named mythological deities like Zeus, Apollo, Osiris, Ra, Hathor as person); titles, ranks, offices, or kinship/possessive/patronymic descriptions without a personal name ("the king", "the general", "Paaker’s father", "Leto’s son", "Aeetes’ son", "son of Aeson"); standalone adjectives or demonyms derived from a place or people ("Bistonian", "Caspian", "Corycian", "Maenalian", "Tritonian", "Nysean", "Colchian" in "Colchian land", "Phrygian" in "Phrygian mainland", "Caucasian" in "Caucasian mountains", "Achaean" in "Achaean Pellene", "Spartan" used as an adjective) and demonym + generic noun phrases ("Colchian women", "Spartan soldiers" — keep only the named people itself like "Colchians", "Achaeans", "Spartans" as group); ships or boats ("Argo"); animals or mythical beasts/monsters ("Lernaean hydra", "Minotaur"); capitalized poetic common nouns or personified abstractions ("Fair", "Love", "Sea"); months, days, languages, book titles, and pronouns.',
    'Answer with JSON only: {"names":[["printed form","person|place|event|group","fullest name"]]}',
    'Passage:',
    passage,
  ].join('\n')
}

export const KIND_BATCH = 12
export const RECORD_BATCH = 8
const BATCH_EXCERPT_LIMIT = 3
const BATCH_EXCERPT_MAX_CHARS = 260
const ALLOWED_KINDS = Object.freeze([...NAME_KINDS, 'other'])

/**
 * Resolves `enable_thinking` for a request effort level:
 * when `--enable-thinking` is NOT set, passes explicit `false` even for `effort === 'low'`
 * so local backends (llama.cpp / TensorFold) never enter slow thinking loops unintentionally.
 */
export function thinkingFlagForEffort(effort, enableThinking = false) {
  return effort !== 'none' && Boolean(enableThinking)
}

/**
 * Computes effective `max_tokens`: only adds the +3000 thinking budget when thinking is actually enabled.
 */
export function effectiveMaxTokens(maxTokens, effort, enableThinking = false) {
  return effort === 'none' || !enableThinking ? maxTokens : maxTokens + 3000
}

/**
 * Resolves the shared cross-book Wikidata cache path and read-only per-work `seedFiles` fallback.
 * Defaults to `<cacheDir>/wikidata-shared.jsonl` when `--wikidata-cache` is omitted while inheriting
 * any existing `<workCache>/wikidata.jsonl` so zero prior lookups are lost.
 */
export function resolveWikidataCacheConfig({ cacheDir, workCache, wikidataCacheOption = null }) {
  const file = wikidataCacheOption ? resolve(wikidataCacheOption) : join(cacheDir, 'wikidata-shared.jsonl')
  const perWorkFile = join(workCache, 'wikidata.jsonl')
  const seedFiles = resolve(perWorkFile) !== resolve(file) && existsSync(perWorkFile) ? [perWorkFile] : []
  return { file, seedFiles }
}

function compactExcerpt(excerpt, { maxChars = BATCH_EXCERPT_MAX_CHARS, forms = [] } = {}) {
  const clean = String(excerpt ?? '').replace(/\s+/gu, ' ').trim()
  if (clean.length <= maxChars) return clean
  let focusStart = -1
  let focusLen = 0
  for (const form of forms) {
    if (!form) continue
    const idx = clean.indexOf(form)
    if (idx >= 0) {
      focusStart = idx
      focusLen = form.length
      break
    }
  }
  if (focusStart < 0) return `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`
  const innerMax = Math.max(1, maxChars - 2)
  const half = Math.max(0, Math.floor((innerMax - focusLen) / 2))
  let start = Math.max(0, focusStart - half)
  const end = Math.min(clean.length, start + innerMax)
  if (end - start < innerMax) start = Math.max(0, end - innerMax)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < clean.length ? '…' : ''
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`
}

function parseBatchItemId(rawId) {
  if (typeof rawId === 'number' && Number.isInteger(rawId)) return rawId
  if (typeof rawId === 'string' && /^\d+$/u.test(rawId.trim())) return Number(rawId.trim())
  return null
}

/**
 * Whether a single-word form is printed straight after one of the book's verified titles ("Master Warrigal",
 * "sor Teodora") OUTSIDE longer forms belonging to other entries (so "sor María" inside another entry's
 * "sor María Monserrat" or "Don José" inside "Don José Bussons" does not exempt bare "María" or "José" from
 * Stage 2 excerpt verification).
 */
export function isPrintedAfterTitleStandalone(fullText, form, titles, otherForms = []) {
  if (!form || form.includes(' ') || !titles || titles.size === 0) return false
  const longerOtherForms = notNamesAround([form], otherForms)
  for (const title of titles) {
    if (!title || title === form) continue
    const titledForm = `${title} ${form}`
    if (longerOtherForms.length === 0) {
      if (formIsPrinted(fullText, titledForm)) return true
      continue
    }
    const masks = [...new Set([...longerOtherForms, ...longerOtherForms.map((longer) => `${title} ${longer}`)])]
    if (timesFormIsPrintedOutside(fullText, titledForm, masks, 1) > 0) return true
  }
  return false
}

/**
 * Selects up to `limit` spread excerpts for Stage 2 kind classification, masking longer forms belonging
 * to other candidate entries so a bare word is judged on its own uncovered occurrences rather than
 * occurrences owned by separate longer entries. Falls back to unmasked excerpts only when every printing
 * sits inside a longer candidate form.
 */
export function selectStage2KindExcerpts(unitItems, forms, otherForms = [], { limit = 4 } = {}) {
  const mask = notNamesAround(forms, otherForms)
  if (mask.length > 0) {
    const picked = excerptsOf(unitItems, forms, { limit, spread: true, notNames: mask })
    if (picked.length > 0) return picked
  }
  return excerptsOf(unitItems, forms, { limit, spread: true })
}

const KIND_CLARIFICATIONS = 'Clarifications: archipelagos and island groups (even when ending in "group", e.g. "Gilbert group", "Paumotu group"), continents/macro-regions ("New World", "Old World"), named inns/taverns/alehouses (even with animal/object sign-names like "the Goat and Bagpipes" or "the Boar\'s Head"), named mythological or religious realms ("Elysium", "Tartarus", "Valhalla", "Paradise", "Aalu"), estates/townships ("Glennaquoich", "Nauhtlan", even when a laird is also called by his estate\'s name or a battle occurred there), and established city or regional territorial designations used geographically ("Imperial City" for Rome, "the Duchy" or "the Peninsula" when naming a geographic territory) are "place" (never "group" or "person"); named fairs ("Wool Fair"), formal assemblies ("the Thing"), formal duels ("Holmgang"), and named ceremonies/rituals/sacrifices ("Horse-sacrifice", "Agnishtoma", "the Red Death") are "event"; named armies/hosts ("Argive host"), named military units/regiments/Cossack kurens (even with place-derived or -sky names in a roll-call like "the kurens turned out: Oumansky, Kanevsky, Steblikovsky"), tribes or clans named in collective descent phrases like "sons of <Clan>" or "children of <People>" (especially with a definite article, distinct from an individual father\'s name in "son of <Father>"), mythological collectives/pairs ("Centaurs", "Ashvinis"), and named religions/faiths/sects ("Christianity", "Church of the Spirit") are "group" (never "person" or "place"); a unique named deity, mythological figure, eponymous saint/patron ("knights of St. Louis"), fictional character ("sketches of Colonel Caustic and Umphraville"), personal sobriquet, alias, nom-de-guerre, or childhood name — even when formed from an ordinary or abstract noun like "the Open Hand" or "阿斗" when excerpts show it naming or addressing a human character, or even if another excerpt depicts the person in a dream or uses the capitalized word as a regular noun — cited/quoted author ("Shakespeare", "Mrs. Hamilton", "Cicero, De Off.", "Baronius\' Universal Chronicle"), imperial temple name or posthumous/reign name alone or with a dynasty prefix ("汉景帝", "景帝", "光武帝", "文皇帝", "宣帝", "宋太祖", "宋神宗", "神宗", "宋仁宗", "仁宗", "明成祖", "成祖", "楚怀王"), conferred princess or noblewoman title serving as one individual\'s name ("文成公主", "长平公主"), or a family name/surname joined to a title, rank, empress/consort rank, official post, or honorific in any word order ("Lord Nelson", "Empress Josephine", "曹丞相", "班后", "董贵妃", "冯妃", "班婕妤", "戚夫人", "陈娘娘", "陈太守", "霍将军") stays "person" even when appearing in a possessive or genitive for their property, land, trees, house, carriage, followers, or family ("stag of Hisi", "moose of Piru", "Smintheus\' grove", "X\'s carriage/trees", "widow of X"), whereas any ship/steamer ("Argo", "Janet Nicoll"), ghost/spectre/phantom/apparition/poltergeist/haunting, named inanimate object/machine/device/instrument/relic/garment/emblem ("the White Hood", "Couchant Leopard"), or named individual animal, pet, hound, wolf, horse, donkey, mount, or bird/parrot ("Argos", "Bucephalus", "Rocinante") is ALWAYS "other", never "person".'

const KIND_OTHER_RULE = '- other: generic monotheistic words for God ("God", "the Lord", "the Almighty", "Providence", "Heaven" — distinct from unique named mythological deities like Zeus, Apollo, Osiris, Ra, Hathor, Hisi, Piru, which are person); a ghost, spectre, phantom, apparition, poltergeist, or haunting, or a generic spiritual concept, soul, or class of personal guardian spirit spoken of with possessives or articles for anyone\'s spirit ("my/her/your soul", "one\'s daemon or genius", "a guardian spirit" — not one unique named deity); a bare title, rank, office, occupation/trader title, local headman/magistrate title, imperial/royal status, chivalric/religious order member title, form of address, territorial/dynastic fief or ruler title standing without a personal name, family name, or posthumous/temple name ("皇帝", "太子", "太上皇", "皇后", "太后", "贵妃", "王爷", "丞相", "陛下", "太守", "先帝", "吴主", "蜀主", "鲁公", "el Rey", "the Colonel", "the king", "the general", "Princess", "the Templar", "Knight of St. John", "Earl of Huntingdon", "King of France", "the chief", "the village headman", "a trader/merchant") — distinct from imperial temple/posthumous names ("汉景帝", "宋神宗", "神宗", "宋仁宗", "仁宗", "明成祖") and surname+title forms ("曹丞相", "班后", "董贵妃", "戚夫人", "陈娘娘"), which ARE person — or kinship/possessive/patronymic description standing without a personal name, even when the excerpts use it for one person ("Paaker’s father", "Leto’s son", "Aeetes’ son", "son of Aeson", "Tydeus\' son", "Arjuna\'s son"), or generic plural social ranks/estates ("the Barons", "the Nobles"); a person\'s name joined to a speech verb or dialogue tag (such as Classical Chinese "XX道：..." meaning "XX said:", not a road or place name); singular or plural personal names used rhetorically as exemplars, types, hypothetical sample names/sounds, or idioms ("a Job", "many Caesars", "the Ciceros and Virgils", "las Martas y Magdalenas", "sounds of Belmour, Belville, Belfield, and Belgrave", "curse of Babel", "sons of Belial"); any religious oath, minced/colloquial oath, dialogue exclamation, or interjection ("¡Jesús!", "¡Ave!", "by Jove!", "par saint Georges!", "Caracco!", "Zounds!", "Parbleu!" or an unfamiliar exclamatory word used at dialogue starts and in exclamation marks rather than denoting a person in the narrative); a standalone place or people adjective, language name ("inquired in Mandingo", "the Mandingo tongue"), singular demonym, or singular ethnic/tribal/political/faction label used as a modifier or with "a/the" for an individual — EVEN when "the <Demonym>" refers to a specific character in the scene ("Bistonian", "Caspian", "Corycian", "Maenalian", "Tritonian", "Nysean", "Colchian", "Phrygian", "Caucasian", "Achaean", "Spartan", "Latian", "Libyan", "Arcadian", "Trojan", "Median", "Parthian", "Gallic", "Egyptian", "Assyrian", "Greek", "Huron", "Mandingo", "Tory", "Royalist", "Redcoat", "Giaour") or a demonym joined to a generic common noun ("Colchian women", "Spartan soldiers", "Huron warrior", "a village of <Demonym>", "<Demonym> countries"); any ship, steamer, or boat ("Argo", "Janet Nicoll"); any inanimate object, machine, device, instrument, artifact, relic, garment/head-dress, weapon, medal/cross, or heraldic shield emblem — even when personified rhetorically ("the White Hood", "Excalibur", "Couchant Leopard"); any animal — including a named individual pet, dog, hound, wolf, horse, donkey, mount, or bird/parrot ("Argos", "Bucephalus", "Rocinante") — or mythical beast/monster ("Lernaean hydra", "Minotaur"); an era name; a common preposition, interjection, or lowercase word capitalized only at sentence starts ("On", "Alas"); a capitalized cosmic element, poetic common noun, or personified abstraction that is not a human character ("Ether", "Fair", "Love", "Sea"), compass direction ("the North"), or common-word institution/building ("the Court", "Castle") when the excerpts do not point to one particular named place, event or group; a month or day; a language; a book, novel, play, poem, series, or scripture title (even when the title names a historical ruler, place, or battle, e.g. "chapter in Job", "read from Job", or a novel titled "The Court of ..." / "The Battle of ...") or any name appearing in the excerpts SOLELY inside the title of a book or literary work (distinct from a cited or quoted author\'s name); an artwork/print/lithograph caption or legend ("with the legend: \'...\'"); a trailing printer/publisher colophon imprint ("BILLING AND SONS, LTD., PRINTERS, GUILDFORD"); or a pronoun.'

/** Stage 2 excerpt-based kind-decision prompt. */
export function buildKindQuestion(label, excerpts, { language }) {
  return [
    `A name printed in a book written in ${language}. Say what it names in these excerpts, and the fullest name the book uses for it.`,
    `Name: ${label}`,
    ...excerpts.map((excerpt, index) => `Excerpt ${index + 1}: ${excerpt}`),
    KIND_WORDS,
    KIND_CLARIFICATIONS,
    KIND_OTHER_RULE,
    'Judge the exact Name printed above on its own — do NOT expand a bare place or people adjective into a surrounding noun phrase ("Colchian" in "Colchian land", "Phrygian" in "Phrygian mainland", "Caucasian" in "Caucasian mountains", "Latian" in "Latian realm", "Median" in "Median dress", or "Achaean" in "Achaean Pellene" / "Achaean girl" is ALWAYS "other", never "place" or "group"; only a plural named people itself like "Colchians", "Achaeans", "Spartans", "Trojans", "Egyptians", "Hellenes", "Carians" is "group"). Do NOT merge a parent’s bare name with a child’s patronymic ("Tyndareus" stays "Tyndareus", not merged into "Polydeuces").',
    'Answer with one JSON object only, nothing else: {"reason": "<brief 5-12 word reason from the excerpts>", "kind": "person" | "place" | "event" | "group" | "other", "full": "fullest name"}',
  ].join('\n')
}

/** Stage 2 batched excerpt-based kind-decision prompt (up to `KIND_BATCH` items per LLM call). */
export function buildBatchedKindQuestion(items, { language }) {
  const renderedItems = items.map((item, index) => {
    const id = Number.isInteger(item.id) ? item.id : index
    const forms = Array.isArray(item.forms) && item.forms.length > 0 ? item.forms : [item.label]
    const excerpts = (item.excerpts ?? [])
      .slice(0, BATCH_EXCERPT_LIMIT)
      .map((excerpt, exIndex) => `  Excerpt ${exIndex + 1}: ${compactExcerpt(excerpt, { maxChars: BATCH_EXCERPT_MAX_CHARS, forms })}`)
    return [`[${id}] Name: ${item.label}`, ...excerpts].join('\n')
  })
  return [
    `Classify each of the following ${items.length} names printed in a book written in ${language}. For each item, say what it names in its excerpts, and the fullest name the book uses for it.`,
    KIND_WORDS,
    KIND_CLARIFICATIONS,
    KIND_OTHER_RULE,
    'Judge each exact Name on its own — do NOT expand a bare place or people adjective into a surrounding noun phrase ("Colchian" in "Colchian land", "Phrygian" in "Phrygian mainland", "Caucasian" in "Caucasian mountains", "Latian" in "Latian realm", "Median" in "Median dress", or "Achaean" in "Achaean Pellene" / "Achaean girl" is ALWAYS "other", never "place" or "group"; only a plural named people itself like "Colchians", "Achaeans", "Spartans", "Trojans", "Egyptians", "Hellenes", "Carians" is "group"). Do NOT merge a parent’s bare name with a child’s patronymic ("Tyndareus" stays "Tyndareus", not merged into "Polydeuces").',
    'Items:',
    ...renderedItems,
    'Return one entry in "results" for EVERY item id above, using its exact integer id. Answer with one JSON object only, nothing else: {"results": [{"id": 0, "reason": "<brief 4-10 word reason>", "kind": "person|place|event|group|other", "full": "fullest name"}, ...]}',
  ].join('\n')
}

/**
 * Parses and strictly validates a batched Stage 2 `kindOf` JSON reply.
 * Returns a `Map<id, { kind, full }>` containing only valid, unique items whose `kind` is in
 * `[...NAME_KINDS, 'other']`. Any missing, duplicated, or malformed item is omitted so the caller
 * falls back to the exact single-entry `kindOf()` call.
 */
export function parseBatchedKindReply(reply, items, { caseless = false } = {}) {
  const results = new Map()
  const parsed = replyObject(reply)
  if (!parsed || !Array.isArray(parsed.results)) return results

  const expected = new Map()
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    const id = Number.isInteger(item?.id) ? item.id : index
    expected.set(id, item)
  }

  const seenIds = new Set()
  const duplicateIds = new Set()
  for (const row of parsed.results) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue
    const id = parseBatchItemId(row.id)
    if (id === null || !expected.has(id)) continue
    if (seenIds.has(id)) {
      duplicateIds.add(id)
      results.delete(id)
      continue
    }
    seenIds.add(id)
    const kind = typeof row.kind === 'string' ? row.kind : null
    if (!kind || !ALLOWED_KINDS.includes(kind)) continue
    const item = expected.get(id)
    const full = cleanForm(row.full, caseless) || item.label
    results.set(id, { kind, full })
  }
  for (const dup of duplicateIds) results.delete(dup)
  return results
}

/** Stage 3 Wikidata / world-map record-disambiguation prompt. */
export function buildChooseRecordQuestion({ entry, kind, records, excerpts, language, where }) {
  const guidance = kind === 'person'
    ? 'Answer with JSON only: {"record": "<record id>" | "none"}. Choose a record ONLY when the excerpts clearly show the book means that very historical person throughout. Answer "none" whenever: the excerpts refer to more than one different person sharing that name (e.g. a common given name like Alexander, Ptolemy, Jonathan, Julia, Demetrius, or Octavia used for several distinct individuals in the book); a candidate lacks a meaningful description or dates matching the excerpts; a candidate belongs to the wrong geographic region or era; a candidate belongs to a child, parent, or relative rather than the entry’s person (e.g. Polydeuces ≠ Tyndareus); the book’s person is invented or another person of the same name; or the homonym is ambiguous. Prefer "none" over guessing on ambiguous homonyms.'
    : 'Answer with JSON only: {"record": "<record id>" | "none"}. Choose a record ONLY when the excerpts clearly show the book means that very place throughout. Answer "none" whenever: the excerpts refer to more than one different place sharing that name (e.g. an Acropolis in Rome vs Athens); a candidate lacks a meaningful description or coordinates matching the excerpts; a candidate belongs to the wrong geographic region or era (e.g. Crimean vs Thracian Chersonesus, Ionian vs Delian Ortygia); the book means another place of the same name or something that is not a place; or the homonym is ambiguous. Prefer "none" over guessing on ambiguous homonyms.'
  return [
    `A ${kind} named in a book written in ${language}, set in ${where}. The excerpts print the name. Which of the records, if any, is the very ${kind} the book means?`,
    `Name in the book: ${entry.label}${entry.forms.length > 1 ? ` (also printed as ${entry.forms.filter((form) => form !== entry.label).slice(0, 4).join(', ')})` : ''}`,
    'Records:',
    ...records.map((record) => `${record.id}: ${record.text}`),
    ...excerpts.map((excerpt, index) => `Excerpt ${index + 1}: ${excerpt}`),
    guidance,
  ].join('\n')
}

/** Stage 3 batched Wikidata / world-map record-disambiguation prompt (up to `RECORD_BATCH` items per LLM call). */
export function buildBatchedChooseRecordQuestion(items, { language, where }) {
  const renderedItems = items.map((item, index) => {
    const id = Number.isInteger(item.id) ? item.id : index
    const entry = item.entry ?? { label: item.label ?? '', forms: item.forms ?? [] }
    const forms = Array.isArray(entry.forms) && entry.forms.length > 0 ? entry.forms : [entry.label]
    const otherForms = forms.filter((form) => form !== entry.label).slice(0, 4)
    const nameLine = `[${id}] Kind: ${item.kind} | Name: ${entry.label}${otherForms.length > 0 ? ` (also printed as ${otherForms.join(', ')})` : ''}`
    const recordLines = [
      '  Records:',
      ...(item.records ?? []).map((record) => `    - ${record.id}: ${record.text}`),
      '    - none',
    ]
    const excerptLines = (item.excerpts ?? [])
      .slice(0, BATCH_EXCERPT_LIMIT)
      .map((excerpt, exIndex) => `  Excerpt ${exIndex + 1}: ${compactExcerpt(excerpt, { maxChars: BATCH_EXCERPT_MAX_CHARS, forms })}`)
    return [nameLine, ...recordLines, ...excerptLines].join('\n')
  })
  return [
    `Disambiguate each of the following ${items.length} people or places named in a book written in ${language}, set in ${where}. For each item, choose the ONE candidate record ID from that item's Records list that is the very person or place the book means, or "none".`,
    'Rules for person items: choose a record ONLY when the excerpts clearly show the book means that very historical person throughout. Answer "none" whenever: the excerpts refer to more than one different person sharing that name (e.g. a common given name like Alexander, Ptolemy, Jonathan, Julia, Demetrius, or Octavia used for several distinct individuals in the book); a candidate lacks a meaningful description or dates matching the excerpts; a candidate belongs to the wrong geographic region or era; a candidate belongs to a child, parent, or relative rather than the entry’s person (e.g. Polydeuces ≠ Tyndareus); the book’s person is invented or another person of the same name; or the homonym is ambiguous.',
    'Rules for place items: choose a record ONLY when the excerpts clearly show the book means that very place throughout. Answer "none" whenever: the excerpts refer to more than one different place sharing that name (e.g. an Acropolis in Rome vs Athens); a candidate lacks a meaningful description or coordinates matching the excerpts; a candidate belongs to the wrong geographic region or era (e.g. Crimean vs Thracian Chersonesus, Ionian vs Delian Ortygia); the book means another place of the same name or something that is not a place; or the homonym is ambiguous.',
    'Prefer "none" over guessing on ambiguous homonyms. Use ONLY a record ID listed under that specific item or "none".',
    'Items:',
    ...renderedItems,
    'Return one entry in "results" for EVERY item id above, using its exact integer id. Answer with one JSON object only, nothing else: {"results": [{"id": 0, "record": "<record id or none>"}, ...]}',
  ].join('\n')
}

/**
 * Parses and strictly validates a batched Stage 3 `chooseRecord` JSON reply.
 * Returns a `Map<id, string>` where each value is strictly in that item's allowed set
 * (`[...records.map(r => r.id), 'none']`). Missing, duplicated, malformed, or out-of-allowed-set
 * items are omitted so the caller falls back to single-entry `chooseRecord()`.
 */
export function parseBatchedChooseRecordReply(reply, items) {
  const results = new Map()
  const parsed = replyObject(reply)
  if (!parsed || !Array.isArray(parsed.results)) return results

  const allowedById = new Map()
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    const id = Number.isInteger(item?.id) ? item.id : index
    allowedById.set(id, new Set([...(item?.records ?? []).map((record) => record.id), 'none']))
  }

  const seenIds = new Set()
  const duplicateIds = new Set()
  for (const row of parsed.results) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue
    const id = parseBatchItemId(row.id)
    if (id === null || !allowedById.has(id)) continue
    if (seenIds.has(id)) {
      duplicateIds.add(id)
      results.delete(id)
      continue
    }
    seenIds.add(id)
    const recordId = typeof row.record === 'string' ? row.record : null
    if (!recordId || !allowedById.get(id).has(recordId)) continue
    results.set(id, recordId)
  }
  for (const dup of duplicateIds) results.delete(dup)
  return results
}

function cachedReadableReply(cache, key, readable) {
  if (!cache || !cache.has(key)) return null
  const first = cache.get(key)
  if (readable(first)) return first
  for (const room of RETRY_ROOMS) {
    const retryKey = `${key}\nmore room: ${room}`
    if (cache.has(retryKey) && readable(cache.get(retryKey))) return cache.get(retryKey)
  }
  return null
}

function decodeKindReply(reply, label, caseless) {
  const kind = kindInReply(reply, ALLOWED_KINDS)
  if (!kind) return null
  const full = cleanForm(replyObject(reply)?.full, caseless)
  return { kind, full: full || label }
}

/**
 * Cache-first batched Stage 2 `kindOf` orchestrator:
 * checks each item's exact single-entry `decisions` cache key first, batches only uncached items
 * in chunks of `batchSize` (`KIND_BATCH = 12`), validates every returned item strictly and stores it
 * under its exact single-entry cache key, and falls back to `fallback(target, index)` for any
 * missing, duplicated, or malformed item (or 1-item tail chunks).
 */
export async function runBatchedKindDecisions(
  targets,
  {
    getExcerpts,
    decisions,
    model,
    language,
    caseless = false,
    effort = 'none',
    concurrency = 1,
    batchSize = KIND_BATCH,
    askBatch,
    fallback,
  },
) {
  const isKindReply = (text) => kindReplyIsRead(text, ALLOWED_KINDS)
  const results = new Array(targets.length).fill(null)
  const uncached = []
  let cachedHits = 0
  let noExcerptCount = 0

  for (let index = 0; index < targets.length; index += 1) {
    const target = targets[index]
    const excerpts = getExcerpts(target)
    if (!excerpts || excerpts.length === 0) {
      noExcerptCount += 1
      continue
    }
    const singleQuestion = buildKindQuestion(target.label, excerpts, { language })
    const singleKey = questionKey(model, singleQuestion)
    const cachedReply = cachedReadableReply(decisions, singleKey, isKindReply)
    if (cachedReply !== null) {
      results[index] = decodeKindReply(cachedReply, target.label, caseless)
      cachedHits += 1
      continue
    }
    uncached.push({ index, target, excerpts, singleKey })
  }

  const fallbacks = []
  let batchedHits = 0
  let batchCalls = 0

  if (uncached.length === 1) {
    fallbacks.push(uncached[0])
  } else if (uncached.length > 1) {
    const chunks = []
    for (let at = 0; at < uncached.length; at += batchSize) {
      const chunk = uncached.slice(at, at + batchSize)
      if (chunk.length === 1) fallbacks.push(chunk[0])
      else chunks.push(chunk)
    }
    const chunkFallbacks = await mapWithConcurrency(chunks, concurrency, async (chunk) => {
      const batchItems = chunk.map((item, id) => ({
        id,
        label: item.target.label,
        forms: item.target.forms,
        excerpts: spread(item.excerpts, BATCH_EXCERPT_LIMIT),
      }))
      const question = buildBatchedKindQuestion(batchItems, { language })
      batchCalls += 1
      const reply = await askBatch(question, Math.max(500, chunk.length * 100), effort)
      const parsed = parseBatchedKindReply(reply, batchItems, { caseless })
      const missed = []
      for (const [id, item] of chunk.entries()) {
        const decided = parsed.get(id)
        if (decided) {
          decisions.set(item.singleKey, JSON.stringify({ kind: decided.kind, full: decided.full }))
          results[item.index] = decided
          batchedHits += 1
        } else {
          missed.push(item)
        }
      }
      return missed
    })
    fallbacks.push(...chunkFallbacks.flat())
  }

  if (fallbacks.length > 0) {
    const fallbackResults = await mapWithConcurrency(fallbacks, concurrency, (item) => fallback(item.target, item.index))
    for (const [fbIndex, item] of fallbacks.entries()) {
      results[item.index] = fallbackResults[fbIndex]
    }
  }

  return {
    results,
    stats: {
      total: targets.length,
      cachedHits,
      batchedHits,
      batchCalls,
      fallbackCount: fallbacks.length,
      noExcerptCount,
    },
  }
}

/**
 * Cache-first batched Stage 3 `chooseRecord` orchestrator:
 * checks each task's exact single-entry `decisions` cache key first, batches only uncached tasks
 * in chunks of `batchSize` (`RECORD_BATCH = 8`), validates every returned record ID strictly against
 * that task's allowed answers (`[...records.map(r => r.id), 'none']`), caches valid answers under
 * the exact single-entry key, and falls back to `fallback(task, index)` for any missing, duplicated,
 * or invalid item (or 1-item tail chunks).
 */
export async function runBatchedRecordChoices(
  tasks,
  {
    getExcerpts,
    decisions,
    model,
    language,
    where,
    concurrency = 1,
    batchSize = RECORD_BATCH,
    askBatch,
    fallback,
    onProgress = null,
  },
) {
  const results = new Array(tasks.length).fill(null)
  const uncached = []
  let cachedHits = 0
  let noExcerptCount = 0

  for (let index = 0; index < tasks.length; index += 1) {
    const task = tasks[index]
    const { entry, kind, records } = task
    const excerpts = getExcerpts(task)
    if (!excerpts || excerpts.length === 0 || !records || records.length === 0) {
      noExcerptCount += 1
      continue
    }
    const singleQuestion = buildChooseRecordQuestion({ entry, kind, records, excerpts, language, where })
    const singleKey = questionKey(model, singleQuestion)
    const answers = [...records.map((record) => record.id), 'none']
    const cachedReply = cachedReadableReply(decisions, singleKey, (text) => Boolean(answerField(text, 'record', answers)))
    if (cachedReply !== null) {
      const chosenId = answerField(cachedReply, 'record', answers)
      results[index] = chosenId && chosenId !== 'none' ? records.find((record) => record.id === chosenId) ?? null : null
      cachedHits += 1
      continue
    }
    uncached.push({ index, task, excerpts, singleKey })
  }

  let looked = cachedHits + noExcerptCount
  const fallbacks = []
  let batchedHits = 0
  let batchCalls = 0

  if (uncached.length === 1) {
    fallbacks.push(uncached[0])
  } else if (uncached.length > 1) {
    const chunks = []
    for (let at = 0; at < uncached.length; at += batchSize) {
      const chunk = uncached.slice(at, at + batchSize)
      if (chunk.length === 1) fallbacks.push(chunk[0])
      else chunks.push(chunk)
    }
    const chunkFallbacks = await mapWithConcurrency(chunks, concurrency, async (chunk) => {
      const batchItems = chunk.map((item, id) => ({
        id,
        entry: item.task.entry,
        kind: item.task.kind,
        records: item.task.records,
        excerpts: spread(item.excerpts, BATCH_EXCERPT_LIMIT),
      }))
      const question = buildBatchedChooseRecordQuestion(batchItems, { language, where })
      batchCalls += 1
      const reply = await askBatch(question, Math.max(300, chunk.length * 50))
      const parsed = parseBatchedChooseRecordReply(reply, batchItems)
      const missed = []
      for (const [id, item] of chunk.entries()) {
        const chosenId = parsed.get(id)
        if (chosenId !== undefined) {
          decisions.set(item.singleKey, JSON.stringify({ record: chosenId }))
          results[item.index] = chosenId !== 'none' ? item.task.records.find((record) => record.id === chosenId) ?? null : null
          batchedHits += 1
          looked += 1
          onProgress?.(looked, tasks.length)
        } else {
          missed.push(item)
        }
      }
      return missed
    })
    fallbacks.push(...chunkFallbacks.flat())
  }

  if (fallbacks.length > 0) {
    const fallbackChosen = await mapWithConcurrency(fallbacks, concurrency, async (item) => {
      const chosen = await fallback(item.task, item.index)
      looked += 1
      onProgress?.(looked, tasks.length)
      return chosen
    })
    for (const [fbIndex, item] of fallbacks.entries()) {
      results[item.index] = fallbackChosen[fbIndex]
    }
  }

  return {
    results,
    stats: {
      total: tasks.length,
      cachedHits,
      batchedHits,
      batchCalls,
      fallbackCount: fallbacks.length,
      noExcerptCount,
    },
  }
}

/** Stage 2 `titles` batch-sort prompt for person forms. */
export function buildPersonTitlesSortQuestion(forms, { language }) {
  return [
    `These are printed forms a list of people took from a book written in ${language}. Some are no personal name: a bare title, rank, office, occupation/trader or local headman title, imperial/royal status, chivalric/religious order member title, kinship/possessive/patronymic description or form of address standing alone without a personal or family name ("皇帝", "太子", "太上皇", "皇后", "太后", "贵妃", "王爷", "丞相", "陛下", "太守", "先帝", "el Rey", "la Reina", "the Colonel", "Princess", "the Templar", "Knight of St. John", "Uncle", "Paaker’s father", "Leto’s son", "Aeetes’ son", "son of Aeson"), a territorial/dynastic fief or ruler title standing without a personal name, family name, or posthumous epithet ("Earl of Huntingdon", "King of France", "吴主", "蜀主", "鲁公"), singular or plural personal names used rhetorically for types, exemplars, or hypothetical sample names ("a Job", "many Caesars", "las Martas y Magdalenas", "Belgrave"), a religious or minced/colloquial oath, dialogue exclamation, or interjection ("by Jove!", "¡Jesús!", "Caracco!", "Zounds!", "Parbleu!"), a ghost, spectre, phantom, apparition, haunting, or generic soul/guardian-spirit term ("one's daemon or guardian spirit"), a common preposition, interjection, adjective, or singular ethnic/tribal/faction label ("On", "Alas", "Socratic", "Auruncan", "Huron", "Redcoat"), a book/novel/play/scripture title or a name appearing solely inside a literary-work title (distinct from a cited author), or a place, inanimate object/machine/device/garment/emblem, military unit, ship/steamer, or named animal/pet/bird/mount ("Europa", "White Hood", "Couchant Leopard", "Job", "Argo", "Janet Nicoll", "Argos", "Bucephalus", "Rocinante").`,
    'A form that holds a personal or divine name or a family name/surname joined to a title, rank, empress/consort rank, official post, or honorific in any word order ("Lord Nelson", "Don Alonso", "Empress Josephine", "曹丞相", "班后", "董贵妃", "冯妃", "班婕妤", "戚夫人", "陈娘娘", "陈太守", "霍将军", "Apollo Ecbasius", "Jasonian Athena"), a conferred princess or noblewoman title serving as one individual\'s name ("文成公主", "长平公主"), a personal nickname/sobriquet, alias, or childhood name ("the Open Hand", "阿斗"), a unique named deity, eponymous saint/patron, or mythological being ("Zeus", "Apollo", "Osiris", "Ra", "Hathor", "Hisi", "Piru"), a courtesy name, or an imperial temple name, posthumous name, or reign name — alone or with a dynasty prefix — that names one individual ("汉景帝", "景帝", "光武帝", "文皇帝", "宣帝", "宋太祖", "宋神宗", "神宗", "宋仁宗", "仁宗", "明成祖", "成祖", "楚怀王") is a name.',
    'List the forms that are no personal name. Answer with JSON only: {"titles": ["form", ...]}',
    `Forms: ${forms.join(', ')}`,
  ].join('\n')
}

/** Stage 2 `titles` per-form excerpt-judging prompt for person forms. */
export function buildPersonTitlesJudgeQuestion(form, excerpts, { language }) {
  return [
    `A list of people was made from a book written in ${language}, and took "${form}" for a person's name.`,
    ...excerpts,
    `Is "${form}" the personal name of one human individual, eponymous saint/patron, or unique named deity/mythological being in this book (a name, fictional character, cited/quoted author, courtesy name, personal nickname/sobriquet, alias, or childhood name — even formed from an ordinary or abstract noun like "the Open Hand" or "阿斗" when excerpts show it naming or addressing a human character — a person's name used in a possessive/genitive for their property, carriage, trees, house, followers, or family, imperial temple name, posthumous name, or reign name — alone or with a dynasty prefix — like "汉景帝", "景帝", "光武帝", "文皇帝", "宣帝", "宋太祖", "宋神宗", "神宗", "宋仁宗", "仁宗", "明成祖", "成祖", "楚怀王", a conferred princess or noblewoman title serving as one individual's name like "文成公主" or "长平公主", or a title, rank, empress/consort rank, official post, honorific, or cult epithet joined to a personal, family, or divine name in any word order like "Lord Nelson", "Empress Josephine", "曹丞相", "班后", "董贵妃", "冯妃", "班婕妤", "戚夫人", "陈娘娘", "陈太守", "霍将军", "Apollo Ecbasius", or "Jasonian Athena")? Or is it a bare title, rank, office, occupation/trader or local headman title, imperial/royal status, chivalric-order member title, territorial/dynastic fief or ruler title standing without a personal/family name or posthumous/temple name ("皇帝", "太子", "太上皇", "皇后", "太后", "贵妃", "王爷", "丞相", "陛下", "太守", "先帝", "吴主", "蜀主", "鲁公", "the Templar", "Earl of Huntingdon", "King of France"), kinship/possessive/patronymic description ("Paaker’s father", "Leto’s son", "Aeetes’ son", "son of Aeson"), singular or plural personal name used rhetorically as an exemplar or hypothetical sample name ("a Job", "many Caesars"), religious or minced/colloquial oath, dialogue exclamation, or interjection ("by Jove!", "¡Jesús!", "Caracco!", "Zounds!", "Parbleu!" or an exclamatory word used at dialogue starts and in exclamation marks rather than naming a person), a ghost, spectre, phantom, apparition, poltergeist, or haunting, generic monotheistic word for God or generic soul/spirit concept ("God", "the Lord", "one's guardian spirit"), common preposition or interjection ("On", "Alas"), place/people adjective or singular ethnic/tribal/faction label ("Bistonian", "Tritonian", "Colchian", "Phrygian", "Achaean", "Huron", "Socratic", "Redcoat"), place, inanimate object/machine/device/garment/emblem ("White Hood", "Couchant Leopard"), book/novel/play/scripture title or name appearing solely inside a literary-work title ("chapter in Job"), ship/steamer ("Argo", "Janet Nicoll"), named animal/pet/bird/mount ("Argos", "Bucephalus", "Rocinante") or monster, or form of address standing alone?`,
    'Answer with JSON only: {"name": "yes" | "no"}',
  ].join('\n')
}

/** Stage 2 `commonWords` batch-sort prompt for place, event, and group forms. */
export function buildCommonWordsSortQuestion(forms, { language }) {
  return [
    `These are printed forms a list of places, events and groups took from a book written in ${language}. Some are no proper name: a common noun or phrase ("三郡" three commanderies, "武士" warriors, "the river", "los ingleses", "the Barons"), singular or plural personal names used rhetorically or idiomatically ("a Job", "many Caesars", "las Martas y Magdalenas", "curse of Babel"), a standalone place or people adjective, language name ("Mandingo" in "Mandingo tongue"), singular demonym, or singular ethnic/tribal/faction label used as a modifier or with "a/the" ("Bistonian", "Caspian", "Tritonian", "Nysean", "Colchian", "Phrygian", "Caucasian", "Achaean", "Latian", "Libyan", "Arcadian", "Trojan", "Median", "Parthian", "Gallic", "Egyptian", "Assyrian", "Greek", "Huron", "Mandingo", "Tory", "Royalist", "Redcoat") or demonym + generic noun phrase ("Colchian women", "Spartan soldiers", "<Demonym> countries", "a <Demonym> village"), a ship/steamer ("Argo", "Janet Nicoll"), a book, novel, play, series, or scripture title (even when named after a place or battle), a newspaper or periodical, a railroad or railway line, an inanimate object/machine/device/garment/emblem ("White Hood", "Couchant Leopard"), an animal, pet, mount, or monster, a capitalized cosmic element or poetic abstraction ("Ether", "Fair", "Love", "Sea"), an artwork/lithograph caption or trailing printer imprint ("PRINTERS, GUILDFORD"), a piece of a title or rank ("鎮南" of 鎮南將軍), or the name of a person. Continents/macro-regions ("New World"), archipelagos/island groups ("Gilbert group"), named oceans, seas, rivers, mountain ranges, foothills, plains, valleys, canyons, passes, divides, and geographic regions (even when made of capitalized landform words like "Mediterranean", "Alps", "the Steppes", "Black Forest", or "Khyber Pass"), named inns/taverns ("the Goat and Bagpipes"), named quarter/landmark complexes ("Necropolis", "Acropolis"), named mythological/religious realms ("Elysium", "Paradise", "Valhalla"), named assemblies/fairs/duels/ceremonies ("the Thing", "Holmgang", "Wool Fair", "Horse-sacrifice", "the Red Death"), plural named peoples ("Trojans", "Romans", "Hellenes", "Carians", "Icelanders", "Hurons", "Mandingoes"), named armies/hosts and military units/kurens ("Argive host", "Kanevsky"), named faiths/sects ("Christianity", "Church of the Spirit"), and named mythological collectives ("Fates", "Muses", "Titans", "Valkyries", "Thyiades", "Centaurs", "Ashvinis") ARE proper names.`,
    'List the forms that are no proper name of a place, event or group. Answer with JSON only: {"forms": ["form", ...]}',
    `Forms: ${forms.join(', ')}`,
  ].join('\n')
}

/** Stage 2 `commonWords` per-form excerpt-judging prompt for place, event, and group forms. */
export function buildCommonWordsJudgeQuestion(form, excerpts, { language }) {
  return [
    `A list of places, events and groups was made from a book written in ${language}, and took "${form}" for a proper name.`,
    ...excerpts,
    `Is "${form}" the proper name of one place (including continents like "New World", island groups like "Gilbert group", named oceans, seas, rivers, mountain ranges, foothills, plains, valleys, canyons, passes, divides, and geographic regions — even when made of capitalized landform words like "the Steppes", "Black Forest", or "Khyber Pass", and even when some excerpts also use the place name attributively as long as the book uses it as a proper geographic name — named inns/taverns like "the Goat and Bagpipes", named landmark complexes like "Necropolis", "Acropolis", regional territorial designations like "the Duchy", and mythological/religious realms like "Elysium", "Paradise", "Valhalla"), event (including battles, fairs, assemblies like "the Thing", duels like "Holmgang", and named rituals like "Horse-sacrifice" or "the Red Death"), or group (including plural named peoples like "Colchians", "Achaeans", "Trojans", "Hellenes", "Hurons", "Mandingoes", tribes/clans in collective descent phrases like "sons of <Clan>", named armies/hosts and military units/kurens like "Argive host" or "Kanevsky", named faiths/sects like "Christianity" or "Church of the Spirit", named castes/priesthoods, and named mythological collectives like "Fates", "Muses", "Thyiades", "Centaurs") in this book? Or is it a common noun or generic rank plural ("the Barons"), an idiom or rhetorical exemplar ("many Caesars", "curse of Babel"), a standalone place or people adjective, language name ("inquired in Mandingo"), singular demonym, or singular ethnic/tribal/faction label ("Bistonian", "Tritonian", "Colchian" in "Colchian land", "Phrygian" in "Phrygian mainland", "Caucasian" in "Caucasian mountains", "Achaean" in "Achaean Pellene", "Latian", "Libyan", "Trojan", "Median", "Parthian", "Gallic", "Egyptian", "Assyrian", "Huron", "Mandingo", "Tory", "Royalist", "Redcoat"), a demonym + generic noun phrase ("Colchian women", "Spartan soldiers", "<Demonym> countries", "a <Demonym> village"), a ship/steamer ("Argo", "Janet Nicoll"), a book, novel, play, series, or scripture title (even when named after a place or battle), a newspaper or periodical, a railroad or railway line, an inanimate object/machine/device/garment/emblem ("White Hood", "Couchant Leopard"), an animal/pet/mount or monster, a cosmic element or poetic abstraction ("Ether", "Fair", "Love", "Sea"), an artwork/lithograph caption or trailing printer imprint ("PRINTERS, GUILDFORD"), a piece of a title or rank, or the name of a person? Answer "yes" whenever one or more excerpts use "${form}" as a proper name of a place, event or group under the policy above, and "no" for the rest.`,
    'Answer with JSON only: {"name": "yes" | "no"}',
  ].join('\n')
}

/** Stage 4 independent three-chapter reference-reading prompt (for coverage). */
export function buildReferenceQuestion(passage, { language }) {
  return [
    `Here is a passage of a book in ${language}. Name every person and every place it mentions by name.`,
    '- A person is one named human individual — real or fictional — or a named deity or mythological being (e.g. Zeus, Apollo, Athena, Poseidon, Demeter, Osiris, Anubis, Ra, Hathor, Seth, Odin, Thor, Hisi, Piru) — called by a name, given name, family name, courtesy name, nickname, imperial temple name or posthumous/reign name ("汉景帝", "景帝", "宋神宗", "神宗", "宋仁宗", "仁宗", "明成祖"), conferred princess/noblewoman title ("文成公主"), or a title, empress/consort rank, official post, honorific, or cult epithet joined to a personal, family, or divine name in any word order ("Don Alonso", "Lord Nelson", "Empress Josephine", "曹丞相", "班后", "董贵妃", "戚夫人", "陈娘娘", "Apollo Ecbasius", "Jasonian Athena"). Do NOT merge a parent’s bare name with a child’s patronymic ("Tyndareus" stays "Tyndareus", not merged into "Polydeuces").',
    '- A place is a named country, continent/hemisphere ("New World"), archipelago or island group ("Gilbert group"), region, province, estate, town, village, quarter or landmark complex ("Necropolis", "Acropolis"), named mythological or religious realm ("Elysium", "Tartarus", "Valhalla", "Paradise"), river, mountain, sea, island, named building, inn or tavern ("the Goat and Bagpipes"), or street. In Classical Chinese, never merge a person\'s name with the following speech verb 道 ("XX道：..." means "XX said:", not a road or place name).',
    'Leave out: peoples, nations, dynasties, tribes, castes, companies, railroads or railway lines, newspapers or periodicals, or named mythological collectives ("Fates", "Muses", "Titans", "Valkyries", "Thyiades"); generic monotheistic words for God ("God", "the Lord", "the Almighty", "Providence", "Heaven" — keep named mythological deities as people); ghosts, spectres, phantoms, apparitions, poltergeists, or hauntings, and generic spiritual concepts, souls, or classes of personal guardian spirits ("my/her soul", "one\'s daemon or guardian spirit"); bare titles, ranks, offices, occupation/trader or local headman titles, imperial/royal statuses, chivalric/religious order member titles, peerage or territorial/dynastic ruler titles standing without a personal name, family name, or posthumous/temple name, or kinship/possessive/patronymic descriptions without a personal name ("the king", "King", "the Duke", "Marquis", "Lord Marquis", "Emir", "the Templar", "Tsarevitch", "Sagamore", "Koschevoi", "Aga", "the Virgin", "Earl of Huntingdon", "the Earl of Salisbury", "King of France", "the general", "皇帝", "太子", "太上皇", "皇后", "太后", "贵妃", "王爷", "丞相", "陛下", "太守", "先帝", "吴主", "蜀主", "鲁公", "Paaker’s father", "Leto’s son", "Aeetes’ son", "Achilles\' son", "Lemminkainen’s mother", "son of Aeson"); singular or plural personal names used rhetorically as exemplars, hypothetical sample names, or idioms ("a Job", "many Caesars", "the Ciceros", "las Martas y Magdalenas", "curse of Babel"); religious or minced/colloquial oaths, dialogue exclamations, or interjections ("by Jove!", "¡Jesús!", "Caracco!", "Zounds!"); generic common-noun buildings, courts, territorial units, compass directions, or possessive place phrases ("Castle", "the Castle", "the Court", "Citadel", "Arthur’s Court", "Court of Arthur", "Dooty’s house", "Achilles\' tomb", "North", "the North", "seven Cantrevs"); standalone adjectives, singular demonyms, or singular ethnic/group epithets derived from a place or people ("Bistonian", "Caspian", "Corycian", "Maenalian", "Tritonian", "Nysean", "Colchian", "Phrygian", "Caucasian", "Achaean", "Spartan" used as an adjective, "Huron", "Tory", "Royalist", "Redcoat") and demonym + generic noun phrases ("Colchian women", "Spartan soldiers"); ships, steamers, boats, trains, or railroad lines ("Argo", "Janet Nicoll"); inanimate objects, machines, devices, instruments, relics, garments, weapons, medals, or heraldic emblems — even when personified rhetorically ("the White Hood", "Excalibur", "Couchant Leopard"); any animals — including named individual pets, dogs, hounds, wolves, horses, donkeys, mounts, or birds/parrots ("Argos", "Bucephalus", "Rocinante") — or mythical beasts/monsters ("Lernaean hydra", "Minotaur"); capitalized cosmic elements, poetic common nouns, or personified abstractions ("Ether", "Fair", "Love", "Sea"); months, days, languages, book, novel, play, or scripture titles and names appearing solely inside a work title ("chapter in Job"), artwork captions, printer imprints, and pronouns.',
    'Write each name exactly as the passage prints it, and each different printed form of the same person or place, with the fullest name the passage gives that person or place.',
    'Answer with JSON only: {"people":[["printed form","fullest name"]],"places":[["printed form","fullest name"]]}',
    'Passage:',
    passage,
  ].join('\n')
}

/**
 * Stage 4 book-wide verification prompt for an uncovered recurring reference candidate:
 * gives the independent `checkModel` spread excerpts across the whole book so a single-passage
 * misreading (such as a recurring named horse/pet/ship/railroad/attributive-only modifier whose
 * nature is stated in another passage) is filtered out without relying on Stage 2's decisions.
 */
export function buildReferenceVerifyQuestion({ label, forms = [label], kind, excerpts, language, where }) {
  const printedNote = forms.length > 1 ? ` (printed forms: ${forms.slice(0, 6).join(', ')})` : ''
  const roleLabel = kind === 'place' ? 'place' : 'person'
  return [
    `An independent reading of a few chapters of a book in ${language}, set in ${where}, listed "${label}"${printedNote} as a ${roleLabel}. Check it against excerpts from across the whole book.`,
    ...excerpts.map((excerpt, index) => `Excerpt ${index + 1}: ${excerpt}`),
    `Is "${label}" genuinely a proper ${roleLabel} name in this book under the policy below, or did the single-passage reading misclassify an excluded non-entity?`,
    '- Keep ("keep": "yes") ONLY when one or more excerpts use the name as a genuine person (one named human individual — real, fictional, or cited/quoted author — personal sobriquet/nickname or childhood name, unique named deity/mythological being, imperial temple name or posthumous/reign name alone or with a dynasty prefix like "汉景帝", "宋神宗", "神宗", "宋仁宗", "仁宗", "明成祖", conferred princess/noblewoman title like "文成公主", or a family name/surname joined to a title, empress/consort rank, official post, or honorific in any word order like "Lord Nelson", "Empress Josephine", "曹丞相", "班后", "董贵妃", "戚夫人", "陈娘娘") OR a genuine place (a named country, continent/hemisphere, archipelago/island group, region, ocean, sea, river, mountain range, foothills, plains, canyon, pass, valley, mountain, province, estate, town, village, quarter/landmark complex, named mythological/religious realm, named building, inn/tavern, or street — including when a real geographic place name is used geographically in at least one excerpt even if other excerpts use it attributively).',
    '- Reject ("keep": "no") when book-wide excerpts show it is: any animal — including a named individual pet, dog, hound, wolf, horse, pony, donkey, or mount, or bird/parrot ("Argos", "Bucephalus", "Rocinante") — or mythical beast; a ship, steamer, boat, train, or railroad/railway line; a newspaper, periodical, book/novel/play/scripture title (or a name appearing solely inside a work title), or artwork caption; a company, people, tribe, dynasty, army, or other group (not a person or place); a bare title, rank, office, occupation/trader or local headman title, imperial/royal status, form of address, territorial/dynastic fief or ruler title standing without a personal name, family name, or posthumous/temple name ("the King", "the Templar", "Earl of Huntingdon", "King of France", "皇帝", "太子", "太上皇", "皇后", "太后", "贵妃", "王爷", "丞相", "陛下", "太守", "先帝", "吴主", "蜀主", "鲁公"), or kinship/possessive/patronymic description without a personal name ("Achilles\' son"); a person\'s name joined to a speech verb or dialogue tag (such as Classical Chinese "XX道：..." meaning "XX said:", not a road or place name); a standalone place/people adjective, singular demonym, or attributive-only modifier phrase that never stands as a place name on its own in the excerpts; an inanimate object, machine, device, instrument, garment, weapon, or emblem — even when personified rhetorically; a ghost, spectre, phantom, apparition, poltergeist, or haunting, or a generic word for God, soul, or guardian spirit; a compass direction, common-noun building/court/institutional designation ("the Court", "the Castle"), possessive generic dwelling ("Dooty\'s house"), rhetorical exemplar, religious or minced oath/dialogue exclamation, capitalized cosmic element or poetic/idiomatic common noun not naming a specific geographic feature ("Ether", "Fair", "Love", "Sea"), or common noun.',
    'Answer with one JSON object only, nothing else: {"reason": "<brief 5-12 word reason from the excerpts>", "keep": "yes" | "no"}',
  ].join('\n')
}

/**
 * Independently verifies every recurring reference entry currently reported as missed by `packCoverage`
 * against book-wide spread excerpts (masking longer forms already held in the pack). Only entries that
 * the check model explicitly rejects (`keep: "no"`) on book-wide context are removed; any entry confirmed
 * (`keep: "yes"`), lacking excerpts, or receiving an unreadable reply stays in `reference` (fail-closed).
 */
export async function filterMissedReferenceEntries(
  reference,
  missedLabels,
  {
    getExcerpts,
    verifyEntry,
    concurrency = 1,
  },
) {
  const bareOf = (label) => (formsWithoutLeadingWords(String(label ?? '')).at(-1) ?? '').replace(/[’‘]/gu, '\'')
  const missedBare = new Set((missedLabels ?? []).map(bareOf).filter(Boolean))
  if (missedBare.size === 0) return { reference, rejected: [] }
  const grouped = new Map()
  for (const entry of reference) {
    const bare = bareOf(entry.label)
    if (!missedBare.has(bare)) continue
    const existing = grouped.get(bare)
    if (existing) {
      for (const form of entry.forms ?? []) if (!existing.forms.includes(form)) existing.forms.push(form)
      if (entry.label.length < existing.label.length) existing.label = entry.label
    } else {
      grouped.set(bare, { bare, label: entry.label, kind: entry.kind, forms: [...(entry.forms ?? [entry.label])] })
    }
  }
  const toCheck = [...grouped.values()]
  if (toCheck.length === 0) return { reference, rejected: [] }
  const verdicts = await mapWithConcurrency(toCheck, concurrency, async (candidate) => {
    const excerpts = getExcerpts(candidate)
    if (!excerpts || excerpts.length === 0) return { candidate, keep: true }
    const keep = await verifyEntry(candidate, excerpts)
    return { candidate, keep: keep !== false }
  })
  const rejectedBare = new Set(verdicts.filter((item) => !item.keep).map((item) => item.candidate.bare))
  if (rejectedBare.size === 0) return { reference, rejected: [] }
  return {
    reference: reference.filter((entry) => !rejectedBare.has(bareOf(entry.label))),
    rejected: verdicts.filter((item) => !item.keep).map((item) => item.candidate.label),
  }
}

const ELLIPTICAL_LIST_HEADING_RE = /^(?:in\s+[^:]{1,65}|(?:these|those|the\s+following)\s+(?:were|in|near|on|at|along|also)\b[^:]{0,65}):$/iu
const SHORT_UNIT_FOLLOW_UP_THRESHOLD = 140
const TERMINAL_SENTENCE_OR_QUOTE_RE = /[.!?。！？…;—–"”’»」』)\]]$/u
const TRAILING_FINIS_RE = /^(?:the\s+end|finis|end)\.?$/iu
const EPIGRAPH_BYLINE_RE = /^(?:[—–-]\s*)?\p{Lu}[\p{L}\p{M}.'’ -]{1,64}$/u

/**
 * Builds a map of list/catalogue lead-in headings and chapter-epigraph quote lead-ins keyed by
 * `unit.address`.
 * 1. When unit `i-1` in the same chapter is a colon-terminated lead-in ("These are the new forts
 *    built in New Epirus:", "In Macedonia:"), unit `i` inherits that heading for Stage 2–4 excerpt
 *    judging so gazetteer/fortress/genealogy lists keep their semantic subject.
 * 2. When unit `i` near the start of a chapter is a short unpunctuated epigraph author/source credit
 *    ("Shakespeare", "Gray") following a short epigraph quotation in unit `i-1`, unit `i` inherits
 *    `${prev} —` so Stage 2–4 see the quotation being attributed rather than a bare word.
 */
export function buildUnitLeadIns(units) {
  const leadIns = new Map()
  if (!Array.isArray(units) || units.length === 0) return leadIns
  let chapterUnitIndex = 0
  for (let i = 0; i < units.length; i += 1) {
    const unit = units[i]
    const prev = i > 0 ? units[i - 1] : null
    if (!prev || prev.book !== unit?.book) chapterUnitIndex = 0
    else chapterUnitIndex += 1
    if (!unit?.address || !prev?.text || prev.book !== unit.book) continue
    const immediate = String(prev.text).replace(/\s+/gu, ' ').trim()
    if (immediate.endsWith(':') && immediate.length <= 220) {
      let combined = immediate
      if (immediate.length <= 68 && ELLIPTICAL_LIST_HEADING_RE.test(immediate)) {
        for (let j = i - 2; j >= Math.max(0, i - 16); j -= 1) {
          const ancestor = units[j]
          if (!ancestor?.text || ancestor.book !== unit.book) break
          const text = String(ancestor.text).replace(/\s+/gu, ' ').trim()
          if (!text.endsWith(':') || text.length > 220) continue
          if (text.length <= 68 && ELLIPTICAL_LIST_HEADING_RE.test(text)) continue
          combined = `${text} ${immediate}`.slice(0, 260)
          break
        }
      }
      leadIns.set(unit.address, combined)
      continue
    }
    const clean = String(unit.text ?? '').replace(/\s+/gu, ' ').trim()
    if (
      chapterUnitIndex <= 3
      && clean.length > 0
      && clean.length <= 65
      && !TERMINAL_SENTENCE_OR_QUOTE_RE.test(clean)
      && EPIGRAPH_BYLINE_RE.test(clean)
      && immediate.length > 0
      && immediate.length <= 420
    ) {
      leadIns.set(unit.address, `${immediate.slice(0, 220)} —`)
    }
  }
  return leadIns
}

/**
 * Builds a map of same-chapter immediate follow-up snippets for very short punctuated narrative
 * units (`< 140` chars, such as one-line dialogue turns) so Stage 2–4 excerpt windows retain the
 * immediate reply sentence without gluing unpunctuated chapter headings, epigraph credits, or
 * `"THE END."` markers onto the next paragraph.
 */
export function buildUnitFollowUps(units) {
  const followUps = new Map()
  if (!Array.isArray(units) || units.length === 0) return followUps
  for (let i = 0; i < units.length - 1; i += 1) {
    const unit = units[i]
    const next = units[i + 1]
    if (!unit?.address || !unit?.text || !next?.text || next.book !== unit.book) continue
    const clean = String(unit.text).replace(/\s+/gu, ' ').trim()
    if (
      clean.length === 0
      || clean.length >= SHORT_UNIT_FOLLOW_UP_THRESHOLD
      || clean.endsWith(':')
      || !TERMINAL_SENTENCE_OR_QUOTE_RE.test(clean)
      || TRAILING_FINIS_RE.test(clean)
    ) continue
    const nextClean = String(next.text).replace(/\s+/gu, ' ').trim()
    if (!nextClean) continue
    followUps.set(unit.address, nextClean.slice(0, SHORT_UNIT_FOLLOW_UP_THRESHOLD))
  }
  return followUps
}

/**
 * Selects up to `limit` representative excerpts for Stage 4 quality checking of `entry`:
 * 1. Masks both `entry.notNames` AND any longer `matchNames` belonging to other pack entries
 *    (so "Bethlen Castle", "Varlaam Monastery", "San Marco", or "Tiberius Claudius Nero" never
 *    bleed into excerpts for "Bethlen", "Varlaam", "Marco", or "Tiberius").
 * 2. Draws up to 2 spread excerpts from `entry`'s attested units inside `chapterSlugs` plus
 *    remaining spread excerpts (up to `limit`) from `entry`'s attested units across the rest of
 *    the book, so book-wide entries are never misjudged on a single passing motto or metaphor.
 * 3. Preserves colon-terminated catalogue/list lead-ins (`unitLeadIns`) and short-unit follow-ups
 *    (`unitFollowUps`) when present so gazetteer entries and short dialogue lines keep context.
 */
export function selectQualityCheckExcerpts(
  entry,
  {
    chapterSlugs = [],
    otherPackForms = [],
    unitByAddress = null,
    unitLeadIns = null,
    unitFollowUps = null,
    fallbackUnitTexts = [],
    limit = 4,
  } = {},
) {
  const forms = Array.isArray(entry?.matchNames) && entry.matchNames.length > 0 ? entry.matchNames : (entry?.forms ?? [])
  const extraMasks = notNamesAround(forms, otherPackForms)
  const mask = [...new Set([...(entry?.notNames ?? []), ...extraMasks])]
  const chapters = new Set(chapterSlugs)
  const chapterUnitTexts = []
  const otherUnitTexts = []
  if (unitByAddress && Array.isArray(entry?.units) && entry.units.length > 0) {
    for (const address of entry.units) {
      const text = unitByAddress.get(address)
      if (!text) continue
      const leadIn = unitLeadIns?.get(address) ?? null
      const after = unitFollowUps?.get(address) ?? null
      const item = leadIn || after ? { text, ...(leadIn ? { leadIn } : {}), ...(after ? { after } : {}) } : text
      if (chapters.has(unitChapter(address))) chapterUnitTexts.push(item)
      else otherUnitTexts.push(item)
    }
  }
  const picked = []
  const seen = new Set()
  const addExcerpts = (list) => {
    for (const excerpt of list) {
      if (seen.has(excerpt)) continue
      seen.add(excerpt)
      picked.push(excerpt)
      if (picked.length >= limit) break
    }
  }
  if (chapterUnitTexts.length > 0) {
    const chapterCap = otherUnitTexts.length > 0 ? Math.min(2, limit) : limit
    addExcerpts(excerptsOf(chapterUnitTexts, forms, { limit: chapterCap, spread: true, notNames: mask }))
  }
  if (picked.length < limit && otherUnitTexts.length > 0) {
    addExcerpts(excerptsOf(otherUnitTexts, forms, { limit: limit - picked.length, spread: true, notNames: mask }))
  }
  if (picked.length === 0 && fallbackUnitTexts.length > 0) {
    addExcerpts(excerptsOf(fallbackUnitTexts, forms, { limit: Math.min(3, limit), spread: true, notNames: mask }))
  }
  if (picked.length === 0 && fallbackUnitTexts.length > 0 && mask.length > (entry?.notNames?.length ?? 0)) {
    addExcerpts(excerptsOf(fallbackUnitTexts, forms, { limit: Math.min(3, limit), spread: true, notNames: entry?.notNames ?? [] }))
  }
  return picked
}

/** Stage 4 per-entry correctness-check prompt. */
export function buildQualityCheckQuestion({ entry, given, excerpts, language, where }) {
  const hasGiven = Boolean(entry?.point || entry?.identity || (typeof given === 'string' && !/^Identity or location given:\s*none$/iu.test(given.trim())))
  const answerRule = hasGiven
    ? 'Answer with one JSON object only, nothing else: {"reason": "<brief 5-12 word reason from the excerpts>", "kind": "right" | "wrong", "identity": "right" | "wrong"}. The kind is right when the excerpts substantiate that the book uses the name for that kind of thing under the kind policy above (even if another sampled excerpt shows a homograph like "on the Eve of Martinmas" alongside biblical "Eve", an eponymous family seat/lord metonymy like "at Bethlen" alongside Count "Bethlen" or "Laird o\' Glennaquoich", or a rallying cry like "Up, Tlateloco!"). The identity is right when the record or location is consistent with the person or place in the excerpts — including when short excerpts print only a given name, surname, or title without repeating the full surname/biography in the record (e.g. Leonardo\'s pupil "Marco" matching "Marco d\'Oggiono, Italian painter, 1470–1540"), or when mentioned in passing, simile, metaphor, or allusion ("A real Apostle Peter" alludes to Saint Peter; "the new Zion" alludes to Mount Zion; "wide as the Black Sea" refers to the Black Sea); a record may write the name in another spelling or script (simplified for traditional characters, another language). Mark identity "wrong" ONLY when the excerpts positively point to a different person or place (wrong era, country, or role) or conflate multiple distinct individuals sharing that name.'
    : 'Answer with one JSON object only, nothing else: {"reason": "<brief 5-12 word reason from the excerpts>", "kind": "right" | "wrong"}. The kind is right when the excerpts substantiate that the book uses the name for that kind of thing under the kind policy above (even if another sampled excerpt shows a homograph like "on the Eve of Martinmas" alongside biblical "Eve", an eponymous family seat/lord metonymy like "at Bethlen" alongside Count "Bethlen" or "Laird o\' Glennaquoich", or a rallying cry like "Up, Tlateloco!").'
  return [
    `A list of names was made from a book in ${language}, set in ${where}. Check one entry of it against excerpts of the book.`,
    `Name: ${entry.label}${entry.matchNames.length > 1 ? ` (printed forms: ${entry.matchNames.slice(0, 6).join(', ')})` : ''}`,
    `Kind given: ${KIND_TEXT[entry.kind]}`,
    ...(hasGiven ? [given] : []),
    ...excerpts.map((excerpt, index) => `Excerpt ${index + 1}: ${excerpt}`),
    'Kind policy: judge what the Name itself denotes across the excerpts, not merely its grammatical role in one phrase, and mark kind "right" whenever one or more excerpts use the name in that kind (even if another sampled excerpt has a homograph or metonymy). Named human individuals, fictional characters ("sketches of Colonel Caustic and Umphraville"), personal nicknames, sobriquets, aliases, noms-de-guerre, or childhood names — even when formed from an ordinary or abstract noun ("the Open Hand", "阿斗") when excerpts show it naming or addressing a human character (even if another excerpt uses the same capitalized word at a sentence start as a regular noun) — imperial temple names and posthumous/reign names alone or with a dynasty prefix ("汉景帝", "景帝", "光武帝", "文皇帝", "宣帝", "宋太祖", "宋神宗", "神宗", "宋仁宗", "仁宗", "明成祖", "成祖", "楚怀王"), conferred princess or noblewoman titles serving as one individual\'s name ("文成公主", "长平公主"), family names/surnames joined to a title, empress/consort rank, official rank, or honorific in any word order ("Lord Nelson", "Empress Josephine", "曹丞相", "班后", "董贵妃", "冯妃", "班婕妤", "戚夫人", "陈娘娘", "陈太守", "霍将军"), cited or quoted authors/historians/poets (including chapter-epigraph attributions like "— Shakespeare" and possessives beside their book title like "Mrs. Hamilton’s \'Glenburnie\'", "Baronius\' Universal Chronicle", "Cicero, De Off."), eponymous saints/patrons ("knights of St. Louis"), and unique named deities/mythological figures (including "Hisi", "Piru", and cult epithets like "Apollo Ecbasius", "Jasonian Athena") are "right" for person — even when the person\'s name or nickname appears inside a possessive or genitive for their property, land, trees, house, carriage, followers, or relatives ("Smintheus\' grove", "recruits of Narvaez", "X\'s carriage/trees/house", "del tío X", "widow of X"), metaphor/allusion ("A real Apostle Peter"), motto ("Welcome to King Monmouth"), or shared with an eponymous family castle/estate ("Bethlen"). Proper place names — including continents/hemispheres ("New World"), archipelagos and island groups (including names ending in "group" like "Gilbert group"), archaic or poetic country/region names, estates ("Glennaquoich", even alongside "Laird o\' Glennaquoich"), named quarter/landmark complexes ("Necropolis", "Acropolis"), named inns/taverns/buildings ("the Goat and Bagpipes"), named mythological/religious realms ("Elysium", "Tartarus", "Valhalla", "Paradise", "Aalu"), and established city or regional territorial designations ("Imperial City" for Rome, "the Duchy", "the Peninsula") — are "right" for place even when used attributively, as a person\'s or animal\'s/breed\'s/product\'s lineage or origin, in a simile/metaphor/oath/war or rallying cry ("Up, Tlateloco!"), metonymically for a territory\'s ruler ("noble Austria"), or as an archive/publication location ("Somersetshire folk", "hermit of Thebaid", "Kálf of Stockahlad", "steed of Mexico", "blood of Persia", "wine of Cyprus", "Warsaw party", "wide as the Black Sea", "like Eryx", "by the Stygian lake", "the new Zion", "tracts in the British Museum", "People of Cornwall and Devonshire"). Named battles (even when named after a place, e.g. "Sedgemoor"), wars, sieges, festivals, games, fairs ("Wool Fair"), formal assemblies ("the Thing"), formal duels ("Holmgang"), and named ceremonies/rituals/self-immolations/sacrifices ("Horse-sacrifice", "Agnishtoma", "Sraddha", "the Red Death") are "right" for event — including when referenced in depictions or accounts ("reliefs of the Olympian games", "teachers of the Red Death"). Named peoples, nations, tribes, clans — including tribes or clans named in collective descent phrases like "sons of <Clan>" or "children of <People>" — dynasties, citizenry, plural demonyms referring to a people ("Athenians", "Spartans", "Romans", "Achaeans", "Colchians", "Galileans", "Hellenes", "Grecians", "Carians", "Icelanders", "Hurons", "Mandingoes"), named armies/hosts ("Argive host"), named military units/regiments/Cossack kurens ("Kanevsky", "Popovichesky", "Steblikovsky"), named mythological collectives or deity pairs ("Fates", "Muses", "Titans", "Valkyries", "Thyiades", "Centaurs", "Ashvinis"), named castes/priesthoods, and named faiths/religions/sects, institutions, companies, societies, or organizations ("Christianity", "Church of the Spirit", "East India Company", "Royal Society") are "right" for group, including in similes ("like cloud-born Centaurs"). Generic monotheistic words for God ("God", "the Lord", "the Almighty", "Providence", "Heaven"), ghosts, spectres, phantoms, apparitions, poltergeists, or hauntings, generic spiritual concepts, souls, or personal guardian spirits ("my/her soul", "one\'s daemon or guardian spirit"), bare titles/ranks/offices/occupations/local headman titles/imperial statuses, chivalric-order member titles, territorial/dynastic fief or ruler titles without a personal name, family name, or posthumous/temple name, or kinship/possessive/patronymic descriptions without a personal name ("the king", "the general", "Princess", "the Templar", "Earl of Huntingdon", "King of France", "皇帝", "太子", "太上皇", "皇后", "太后", "王爷", "丞相", "陛下", "太守", "先帝", "吴主", "蜀主", "鲁公", "Paaker’s father", "Leto’s son", "Aeetes’ son", "son of Aeson"), generic plural social ranks ("the Barons"), a person\'s name joined to a speech verb or dialogue tag (such as Classical Chinese "XX道：..." meaning "XX said:"), singular or plural personal names used rhetorically as exemplars, hypothetical sample names, or idioms ("a Job", "many Caesars", "the Ciceros", "las Martas y Magdalenas", "sounds of Belmour, Belville, Belfield, and Belgrave", "curse of Babel"), religious or minced/colloquial oaths, dialogue exclamations, or interjections ("by Jove!", "¡Jesús!", "Caracco!", "Zounds!"), standalone place or people adjectives, language names ("inquired in Mandingo"), singular demonyms, and singular ethnic/tribal/faction labels used as modifiers or with "a/the" ("Bistonian", "Caspian", "Corycian", "Maenalian", "Tritonian", "Nysean", "Colchian", "Phrygian", "Caucasian", "Achaean", "Spartan", "Latian", "Libyan", "Median", "Parthian", "Gallic", "Egyptian", "Assyrian", "Huron", "Mandingo", "Tory", "Royalist", "Redcoat" — NOT a plural people name like "Athenians" or "Hurons") and demonym + generic noun phrases ("Colchian women", "Spartan soldiers", "<Demonym> countries", "a <Demonym> village"), ships, steamers, or boats ("Argo", "Janet Nicoll"), inanimate objects, machines, devices, instruments, relics, garments, weapons, or heraldic shield emblems — even when personified rhetorically ("the White Hood", "Excalibur", "Couchant Leopard"), any animals — including named individual pets, dogs, hounds, wolves, horses, donkeys, mounts, or birds/parrots ("Argos", "Bucephalus", "Rocinante") — or mythical beasts/monsters ("Lernaean hydra", "Minotaur"), capitalized cosmic elements, poetic common nouns, or personified abstractions that are not human characters ("Ether", "Fair", "Love", "Sea"), months, days, languages, book, novel, play, series, or scripture titles themselves and names appearing solely inside a book or literary-work title ("chapter in Job", distinct from a cited author\'s name), artwork/lithograph captions, trailing printer imprints ("PRINTERS, GUILDFORD"), and pronouns are "wrong".',
    answerRule,
  ].join('\n')
}

/**
 * Evaluates Stage 4 quality metrics against `NAME_PACK_THRESHOLDS` so builds fail fast
 * before spending GPU time on Stage 5 person–place relations.
 */
export function qualityGateProblems(quality, { thresholds = NAME_PACK_THRESHOLDS } = {}) {
  const isShare = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
  if (!quality || typeof quality !== 'object') return ['no quality block']
  const problems = []
  if (!isShare(quality.coverage)) {
    problems.push(quality.reference?.recurring > 0 ? 'coverage is null or invalid' : 'quality coverage is not a share')
  } else if (quality.coverage < thresholds.coverage) {
    problems.push(`coverage ${quality.coverage} is below ${thresholds.coverage}`)
  }
  if (!Number.isInteger(quality.checkedEntries) || quality.checkedEntries < 1) {
    problems.push('quality checked no entries')
  }
  if (!isShare(quality.correctness)) {
    problems.push(quality.checkedEntries > 0 ? 'correctness is null or invalid' : 'quality correctness is not a share')
  } else if (quality.correctness < thresholds.correctness) {
    problems.push(`correctness ${quality.correctness} is below ${thresholds.correctness}`)
  }
  return problems
}

const VALUE_OPTIONS = new Set(['packs', 'apps', 'url', 'model', 'check-model', 'cache', 'wikidata-cache', 'gpu-lock', 'setting', 'api', 'cookie', 'out', 'concurrency', 'batch-size', 'relations-mode'])
const BOOLEAN_FLAGS = new Set(['no-relations', 'no-pin', 'no-wikidata', 'enable-thinking', 'verify'])

function parseCliArgs(argv) {
  const options = new Map()
  const flags = new Set()
  const positionals = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2)
      if (BOOLEAN_FLAGS.has(name)) {
        flags.add(name)
        continue
      }
      if (eq >= 0) {
        options.set(name, arg.slice(eq + 1))
        continue
      }
      if (VALUE_OPTIONS.has(name)) {
        const next = argv[i + 1]
        if (next !== undefined && !next.startsWith('--')) {
          options.set(name, next)
          i += 1
        }
        continue
      }
      // Treat unknown --flag without value gracefully as a flag.
      flags.add(name)
      continue
    }
    positionals.push(arg)
  }
  return {
    workId: positionals[0],
    option: (name) => options.get(name),
    flag: (name) => flags.has(name),
  }
}

async function main() {
const { workId, option, flag } = parseCliArgs(process.argv.slice(2))
for (const required of ['packs', 'url', 'model', 'cache']) {
  if (!workId || !option(required)) {
    console.error('Usage: build-work-names.mjs <workId> --packs <folder> --url <url> --model <id> --cache <folder> [--apps <folder>] [--check-model <id>] [--out <folder>] [--wikidata-cache <file>] [--concurrency <N>] [--batch-size <N>] [--gpu-lock <folder>] [--setting <from>:<to>] [--api <url> --cookie <file>] [--no-wikidata] [--no-relations] [--no-pin]')
    process.exit(2)
  }
}

const { readInstalledEdition } = await load('scripts/data/work-text.mjs')
const { chat, nodeEndpoint, routeFunctions } = await load('scripts/data/memex-node-chat.mjs')
const { LineCache, readableThrough } = await load('scripts/data/build-cache.mjs')
const { wikidataClient, lookupLanguages, languageName } = await load('scripts/data/wikidata-names.mjs')
const { dataSourceOfFeature, packDataSources } = await load('scripts/data/name-data-sources.mjs')
const { pinWorkNames } = await load('scripts/data/pin-work-names.mjs')
const { HISTORICAL_LITERATURE_WORKS } = await load('server/corpus/historical-literature-works.mjs')
const { releaseResourceCatalog } = await load('server/resource-catalog.mjs')
const { mineNames } = await load('server/corpus/name-mining.mjs')
const { uniqueNameKey } = await load('server/corpus/name-keys.mjs')
const { findNameClaims } = await load('server/corpus/prose-names.mjs')
const { isPrintedBeforeOtherNames, isTitleInThePlural, titlesBeforePeople, givenNamesOfFullNames, joinSplitPeople, addAddressedForms } = await load('server/corpus/name-forms.mjs')
const { recordFitsEntry } = await load('server/corpus/name-identity.mjs')
const { entriesInChapters, gatherEntries, isCaselessText, isUnspacedText, measuredChapters, needsKindDecision, namesInReply, packCoverage, readingPassages } = await load('server/corpus/name-reading.mjs')
const { NAME_PACK_BUILDER_V3, NAME_PACK_FORMAT_V3, NAME_PACK_LISTS, validatePack, withoutExcluded } = await load('server/corpus/work-names.mjs')

// ---- the graphics card -------------------------------------------------------------------------------------
const gpuLock = option('gpu-lock')
const lockOwner = gpuLock ? join(gpuLock, 'owner.txt') : null
function processRuns(pid) {
  try { process.kill(pid, 0); return true } catch (error) { return error.code === 'EPERM' }
}
function releaseLock() {
  if (!gpuLock) return
  try {
    if (readFileSync(lockOwner, 'utf8').startsWith(`pid ${process.pid} `)) { unlinkSync(lockOwner); rmdirSync(gpuLock) }
  } catch { /* not ours, or already given back */ }
}
if (gpuLock) {
  for (let waited = 0; ; waited += 30) {
    try {
      mkdirSync(gpuLock)
      writeFileSync(lockOwner, `pid ${process.pid} names pack of ${workId}, since ${new Date().toISOString()}\n`)
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      // A lock whose holder on this computer has ended (stopped hard, so it could not give the lock back) is taken over.
      const holder = Number(/^pid (\d+) /u.exec(existsSync(lockOwner) ? readFileSync(lockOwner, 'utf8') : '')?.[1])
      if (holder && !processRuns(holder)) {
        console.log(`${workId}: the lock was held by process ${holder}, which has ended; it is taken over`)
        unlinkSync(lockOwner)
        rmdirSync(gpuLock)
        continue
      }
      if (waited % 300 === 0) console.log(`${workId}: the graphics card is taken (${gpuLock}); waiting`)
      await new Promise((resolve) => setTimeout(resolve, 30_000))
    }
  }
  process.on('exit', releaseLock)
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130))
}

// ---- time per stage -----------------------------------------------------------------------------------------
const startedAt = new Date()
const stages = {}
let stageStart = Date.now()
const stage = (name) => {
  const now = Date.now()
  const seconds = Math.round((now - stageStart) / 100) / 10
  stages[name] = seconds
  stageStart = now
  console.log(`${workId}: ${name} took ${seconds} s`)
}
const workCache = join(option('cache'), workId)
mkdirSync(workCache, { recursive: true })
function recordTime(outcome) {
  const file = join(workCache, 'timing.json')
  const timing = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { workId, runs: [] }
  timing.runs.push({ startedAt: startedAt.toISOString(), seconds: Math.round((Date.now() - startedAt.getTime()) / 1000), stages, outcome })
  writeFileSync(file, `${JSON.stringify(timing, null, 1)}\n`)
}

// ---- the text ---------------------------------------------------------------------------------------------------
const work = HISTORICAL_LITERATURE_WORKS.find((candidate) => candidate.id === workId)
if (!work) throw new Error(`${workId} is not a work of the catalog.`)
const catalogEntry = releaseResourceCatalog.find((entry) => entry.validator?.workId === workId)
const { setting, settingPlace } = resolveWorkSetting(workId, { catalogEntry, settingOption: option('setting') })
const defaultOutDir = join(root, 'reviewed-sources', 'work-names')
const outDir = option('out') ? resolve(option('out')) : defaultOutDir

// Prevent multiple shard/stealer workers from building the same book concurrently.
if (!flag('no-work-lock')) {
  const targetOutFile = join(outDir, `${workId}.names.json`)
  if (!flag('force') && existsSync(targetOutFile)) {
    try {
      const existingPack = JSON.parse(readFileSync(targetOutFile, 'utf8'))
      if (existingPack?.format === NAME_PACK_FORMAT_V3 && existingPack?.workId === workId) {
        console.log(`${workId}: valid ${NAME_PACK_FORMAT_V3} pack already exists at ${targetOutFile}; skipping`)
        process.exit(0)
      }
    } catch { /* rebuild if unreadable */ }
  }
  const workLocksRoot = join(option('cache'), '.work-locks')
  mkdirSync(workLocksRoot, { recursive: true })
  const workLockDir = join(workLocksRoot, `${workId}.lock`)
  const workLockOwner = join(workLockDir, 'owner.txt')
  const releaseWorkLock = () => {
    try {
      if (existsSync(workLockOwner) && readFileSync(workLockOwner, 'utf8').startsWith(`pid ${process.pid} `)) {
        unlinkSync(workLockOwner)
        rmdirSync(workLockDir)
      }
    } catch { /* already released */ }
  }
  for (;;) {
    try {
      mkdirSync(workLockDir)
      writeFileSync(workLockOwner, `pid ${process.pid} ${workId} since ${new Date().toISOString()}\n`)
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const holder = Number(/^pid (\d+) /u.exec(existsSync(workLockOwner) ? readFileSync(workLockOwner, 'utf8') : '')?.[1])
      if (holder && holder !== process.pid && processRuns(holder)) {
        console.log(`${workId}: already actively building in PID ${holder}; skipping duplicate worker`)
        process.exit(75)
      }
      try { if (existsSync(workLockOwner)) unlinkSync(workLockOwner) } catch { /* ignore */ }
      try { rmdirSync(workLockDir) } catch { /* ignore */ }
    }
  }
  process.on('exit', releaseWorkLock)
  if (!gpuLock) {
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130))
  }
}

const { parsed, edition } = await readInstalledEdition(root, workId, option('packs'))
// Skip paratext divisions (Prefaces/Introductions/Forewords) and never feed unit.footnotes into narrative mining.
const narrativeBooks = narrativeBooksOf(parsed.books)
const skippedParatext = parsed.books.length - narrativeBooks.length
const units = narrativeBooks.flatMap((book) => book.units.map((unit) => ({ book: book.slug, address: `${book.slug}/${unit.unit}`, text: unit.text })))
const unitTexts = units.map((unit) => unit.text)
const unitLeadIns = buildUnitLeadIns(units)
const unitFollowUps = buildUnitFollowUps(units)
const excerptUnitItems = units.map((unit) => {
  const leadIn = unitLeadIns.get(unit.address)
  const after = unitFollowUps.get(unit.address)
  return leadIn || after ? { text: unit.text, ...(leadIn ? { leadIn } : {}), ...(after ? { after } : {}) } : unit.text
})
const fullText = unitTexts.join('\n')
const caseless = isCaselessText(fullText)
// A script without spaces between words (Chinese) packs more text into a character and runs one name into the next.
const unspaced = isUnspacedText(fullText)
const languages = lookupLanguages(edition.language, work.originalLanguage, { latin: !caseless })
const language = languageName(edition.language)
const where = [settingPlace, `${setting.startYear}–${setting.endYear}`].filter(Boolean).join(', ')
console.log(`${workId}: ${edition.id}, ${language}, ${narrativeBooks.length} narrative chapters (${skippedParatext} paratext skipped), ${units.length} units, ${fullText.length} characters; looked up in ${languages.join(', ')}`)

// ---- the model ----------------------------------------------------------------------------------------------------
const appsDir = option('apps')
const url = option('url')
const model = option('model')
const checkModel = option('check-model') ?? model
const withRelations = !flag('no-relations')
const verifyRelations = flag('verify')
const relationsMode = String(option('relations-mode') ?? 'window').trim().toLowerCase()
const enableThinking = flag('enable-thinking')
const useWikidata = !flag('no-wikidata')
const concurrency = Math.max(1, Math.floor(Number(option('concurrency') ?? (appsDir ? 1 : 4)) || 1))
const batchSize = Math.max(1, Math.floor(Number(option('batch-size') ?? 16)) || 16)
const via = appsDir ? 'Minnex Node' : 'Direct OpenAI-compatible HTTP'
console.log(`${workId}: model=${model}, checkModel=${checkModel}, via=${via}, concurrency=${concurrency}, batchSize=${batchSize}, wikidata=${useWikidata ? 'on' : 'off'}, out=${outDir}`)
let socket = null
if (appsDir) {
  socket = nodeEndpoint(appsDir)
  await routeFunctions(socket, { url, label: 'Model backend on this computer', functions: { 'name-read': model, 'name-check': checkModel, ...(withRelations ? { 'name-relations': model } : {}) } })
}
// Most questions want the answer, not a model's thinking on the way to it. When `--enable-thinking` is not
// set, pass explicit `enable_thinking: false` even on `effort: 'low'` and avoid inflating `maxTokens` so
// local backends never trigger unintended slow thinking loops.
const ask = appsDir
  ? (functionName, chosen, question, maxTokens, effort = 'none') => {
    const flagThinking = thinkingFlagForEffort(effort, enableThinking)
    return chat(socket, {
      model: chosen,
      functionName,
      maxTokens: effectiveMaxTokens(maxTokens, effort, enableThinking),
      options: {
        reasoning_effort: effort,
        ...(typeof flagThinking === 'boolean' ? { chat_template_kwargs: { enable_thinking: flagThinking } } : {}),
      },
      messages: [{ role: 'user', content: question }],
    })
  }
  : (_functionName, chosen, question, maxTokens, effort = 'none') => openAiChatRequest(url, {
    model: chosen,
    messages: [{ role: 'user', content: question }],
    maxTokens: effectiveMaxTokens(maxTokens, effort, enableThinking),
    effort,
    enableThinking: thinkingFlagForEffort(effort, enableThinking),
  })
const reading = new LineCache(join(workCache, 'reading.jsonl'))
const decisions = new LineCache(join(workCache, 'decisions.jsonl'))
// Every decision is asked through `decide`: a reply that is empty or cannot be read is asked again with more room
// (readableThrough), and the builder logs how many replies needed it.
const decisionReplies = { retried: 0, unreadable: 0 }
const decide = (question, maxTokens, effort, readable) => readableThrough(decisions, questionKey(model, question), (room) => ask('name-read', model, question, room ?? maxTokens, effort), readable, { counts: decisionReplies })
const checks = new LineCache(join(workCache, 'check.jsonl'))
const wikidataCacheConfig = resolveWikidataCacheConfig({
  cacheDir: option('cache'),
  workCache,
  wikidataCacheOption: option('wikidata-cache'),
})
const wikidataCache = useWikidata ? new LineCache(wikidataCacheConfig.file, { seedFiles: wikidataCacheConfig.seedFiles }) : null
const wikidata = useWikidata ? wikidataClient({ cache: wikidataCache }) : null

const readingQuestion = (passage) => buildReadingQuestion(passage, { language })

const PASSAGE_LIMIT = unspaced ? 1500 : 5000
let unreadable = 0

async function readPassage(text, depth = 0) {
  const question = readingQuestion(text)
  const reply = await reading.through(questionKey(model, question), () => ask('name-read', model, question, 4000))
  // A name the reply gives another kind ("animal", "horse", "ship") is kept as "other": it votes for no kind, and
  // its entry is decided on excerpts.
  const names = namesInReply(reply, text, { caseless, otherKinds: true })
  if (names) return names
  // A reply cut short or not in the asked shape: the passage is read again in two halves.
  if (depth >= 3 || text.length < 300) { unreadable += 1; return [] }
  const middle = text.length / 2
  let cut = text.lastIndexOf('\n', middle)
  if (cut < text.length / 4) cut = Math.floor(middle)
  return [...await readPassage(text.slice(0, cut), depth + 1), ...await readPassage(text.slice(cut), depth + 1)]
}

// ---- 1. reading -----------------------------------------------------------------------------------------------
const passages = readingPassages(units, PASSAGE_LIMIT)
let completedPassages = 0
let totalReadNames = 0
const passageResults = await mapWithConcurrency(passages, concurrency, async (passage) => {
  const names = await readPassage(passage.text)
  completedPassages += 1
  totalReadNames += names.length
  if (completedPassages % 25 === 0 || completedPassages === passages.length) {
    console.log(`${workId}: read ${completedPassages} of ${passages.length} passages, ${totalReadNames} names, ${Math.round((Date.now() - startedAt.getTime()) / 1000)} s`)
  }
  return names.map((name) => ({ ...name, book: passage.book }))
})
const mentions = passageResults.flat()
stage('reading')

// ---- 2. entries ---------------------------------------------------------------------------------------------------
const kindQuestion = (label, excerpts) => buildKindQuestion(label, excerpts, { language })
const isKindReply = (text) => kindReplyIsRead(text, ALLOWED_KINDS)

let stage2FormsPool = []
const stage2ExcerptsFor = (forms) => selectStage2KindExcerpts(
  excerptUnitItems,
  forms,
  stage2FormsPool.filter((form) => !forms.includes(form)),
  { limit: 4 },
)

async function kindOf(label, forms, effort = 'none') {
  const excerpts = stage2ExcerptsFor(forms)
  if (excerpts.length === 0) return null
  const question = kindQuestion(label, excerpts)
  const reply = await decide(question, 220, effort, isKindReply)
  return decodeKindReply(reply, label, caseless)
}

async function decideKindsBatched(targets, { effort = 'none', fallback }) {
  const { results, stats } = await runBatchedKindDecisions(targets, {
    getExcerpts: ({ forms }) => stage2ExcerptsFor(forms),
    decisions,
    model,
    language,
    caseless,
    effort,
    concurrency,
    batchSize: KIND_BATCH,
    askBatch: (question, maxTokens, batchEffort) => ask('name-read', model, question, maxTokens, batchEffort),
    fallback,
  })
  if (stats.total > 0) {
    console.log(`${workId}: kind decisions (effort=${effort}): ${stats.total} total (${stats.cachedHits} cached, ${stats.batchedHits} batched in ${stats.batchCalls} calls, ${stats.fallbackCount} single fallbacks, ${stats.noExcerptCount} no-excerpt)`)
  }
  return results
}

const entries = gatherEntries(mentions)
const allInitialEntryForms = [...new Set(entries.flatMap((entry) => entry.forms))]
stage2FormsPool = allInitialEntryForms
// A name the passages gave two kinds is decided on excerpts from all over the book, and so is every place, group
// and event: a passage easily takes a ship for a place, or a language or a word for a people used as an adjective
// ("Dutch farmers") for a group. Which people are decided as well: needsKindDecision. A person whose every form is
// one word, and that the book also prints straight after one of its titles ("Master Warrigal") outside longer
// forms of other entries, is a person whatever else the word names: it is marked `afterTitle`, and not decided for that alone.
let kindsDecided = 0
let afterTitles = 0
const isOverwhelminglyLowercaseWord = (form) => {
  if (!form || form.includes(' ')) return false
  const lower = form.toLocaleLowerCase()
  if (lower === form) return false
  const upperCount = timesFormIsPrinted(fullText, form, 200)
  if (upperCount === 0) return false
  return timesFormIsPrinted(fullText, lower, upperCount * 4) >= upperCount * 4
}
if (!caseless && !unspaced) {
  const titles = titlesBeforePeople(fullText, entries)
  for (const entry of entries) {
    if (entry.kind !== 'person' || entry.forms.some((form) => form.includes(' '))) continue
    const otherForms = allInitialEntryForms.filter((form) => !entry.forms.includes(form))
    // A common lowercase word like preposition "On" ("King On" vs 1,600+ lowercase "on") must still be verified on excerpts,
    // and a titled prefix printed only inside a longer person entry ("sor María Monserrat") does not verify the bare first word.
    entry.afterTitle = entry.forms.some((form) => isPrintedAfterTitleStandalone(fullText, form, titles, otherForms) && !isOverwhelminglyLowercaseWord(form))
    if (entry.afterTitle) afterTitles += 1
  }
}
const entriesToDecide = entries.filter((entry) => needsKindDecision(entry, { caseless }) || (!caseless && entry.kind === 'person' && entry.forms.some(isPossessiveOrRelationalPersonForm)))
const decidedKinds = await decideKindsBatched(
  entriesToDecide.map((entry) => ({ entry, label: entry.label, forms: entry.forms })),
  { effort: 'none', fallback: ({ entry }) => kindOf(entry.label, entry.forms) },
)
for (const [index, entry] of entriesToDecide.entries()) {
  const decided = decidedKinds[index]
  kindsDecided += 1
  if (decided) entry.kind = decided.kind
}
let formsDropped = 0

// Deterministically drop bare possessive/relational kinship person descriptions ("Tydeus' son", "Arjuna's son",
// "Virata's daughter", "Phalguni's son") so they never leak past Stage 2 LLM decisions.
if (!caseless && !unspaced) {
  for (const entry of entries) {
    if (entry.kind !== 'person') continue
    const kinship = entry.forms.filter(isBareKinshipOrPossessivePersonDescription)
    if (kinship.length === 0) continue
    entry.forms = entry.forms.filter((form) => !kinship.includes(form))
    entry.dropped = [...(entry.dropped ?? []), ...kinship]
    formsDropped += kinship.length
    if (entry.forms.length === 0) { entry.kind = 'a kinship description on its own'; continue }
    if (!entry.forms.includes(entry.label)) entry.label = entry.forms[0]
  }
}

// Forms that are no name, though a passage took them for one, are sorted out in two steps: the forms are first
// sorted many at a time, and each form sorted out that holds no other kept form is then judged on excerpts, with
// thinking. A title, office or form of address standing alone ("丞相", "陛下", "the Colonel") is no person's name:
// the book gives it to whoever holds it. A common noun ("三郡", "武士"), a piece of a title ("鎮南" of 鎮南將軍)
// or a person's name is no name of a place, event or group.
const SORT_BATCH = 60
async function notNames(kinds, sortQuestion, field, judgeQuestion) {
  const forms = [...new Set(entries.filter((entry) => kinds.includes(entry.kind)).flatMap((entry) => entry.forms))]
  const batches = []
  for (let at = 0; at < forms.length; at += SORT_BATCH) batches.push(forms.slice(at, at + SORT_BATCH))
  const batchSorted = await mapWithConcurrency(batches, concurrency, async (batch) => {
    const question = sortQuestion(batch)
    const reply = await decide(question, 1500, 'none', (text) => Array.isArray(replyObject(text)?.[field]))
    const listed = replyObject(reply)?.[field]
    return Array.isArray(listed) ? listed.map((item) => cleanForm(item, caseless)).filter((form) => batch.includes(form)) : []
  })
  const sortedOut = new Set(batchSorted.flat())
  const kindGroup = kinds.includes('person') ? 'person' : 'other'
  const keptForms = forms.filter((other) => !sortedOut.has(other))
  // Single-word person forms that appear lowercase >= 2 times and NEVER mid-sentence capitalized
  // (e.g. colloquial dialogue interjections or minced oaths after "—" / "¡") always go to excerpt
  // judging even when the bare-list sorter could not identify them without context.
  const sentenceStartSuspicious = kindGroup === 'person' && !caseless && !unspaced
    ? forms.filter((form) => !sortedOut.has(form) && isSentenceStartOnlyLowercaseForm(fullText, form))
    : []
  const toJudge = [
    ...[...sortedOut].filter((form) => !formHoldsKeptName(form, keptForms, { unspaced, kindGroup })),
    ...sentenceStartSuspicious,
  ]
  const judgeResults = await mapWithConcurrency(toJudge, concurrency, async (form) => {
    const excerpts = selectStage2KindExcerpts(
      excerptUnitItems,
      [form],
      stage2FormsPool.filter((other) => other !== form),
      { limit: 4 },
    )
    if (excerpts.length === 0) return false
    const question = judgeQuestion(form, excerpts.map((excerpt, index) => `Excerpt ${index + 1}: ${excerpt}`))
    const reply = await decide(question, 60, 'low', (text) => answerField(text, 'name', ['yes', 'no']))
    return answerField(reply, 'name', ['yes', 'no']) === 'no'
  })
  const out = new Set()
  for (const [index, form] of toJudge.entries()) {
    if (judgeResults[index]) out.add(form)
  }
  for (const entry of entries.filter((candidate) => kinds.includes(candidate.kind))) {
    const gone = entry.forms.filter((form) => out.has(form))
    if (gone.length === 0) continue
    entry.forms = entry.forms.filter((form) => !out.has(form))
    entry.dropped = [...(entry.dropped ?? []), ...gone]
    if (entry.forms.length === 0) { entry.kind = entry.kind === 'person' ? 'a title on its own' : 'no name'; continue }
    formsDropped += gone.length
    if (!entry.forms.includes(entry.label)) entry.label = entry.forms[0]
  }
  return { sorted: sortedOut.size, out: out.size, forms: [...out] }
}
const titles = await notNames(
  ['person'],
  (forms) => buildPersonTitlesSortQuestion(forms, { language }),
  'titles',
  (form, excerpts) => buildPersonTitlesJudgeQuestion(form, excerpts, { language }),
)
const commonWords = await notNames(
  ['place', 'event', 'group'],
  (forms) => buildCommonWordsSortQuestion(forms, { language }),
  'forms',
  (form, excerpts) => buildCommonWordsJudgeQuestion(form, excerpts, { language }),
)

// A form the book prints straight before another person's name ("太傅陳蕃", "Colonel Brandon", "Don Pedro Velarde") is
// a title written before names, whoever held it, and no name of its entry: it is taken out where the book does
// so twice or more and in a tenth of its printings at least. This holds for an entry of any kind: "Don" the
// river is the title of the men printed after it. A person keeps the forms that are no title; an entry of
// another kind whose every form is such a title is no entry. Two names in a list with no mark between them
// ("曹操張魯") are no title.
const personOf = new Map(entries.filter((entry) => entry.kind === 'person').flatMap((entry) => entry.forms.map((form) => [form, entry])))
let titlesBeforeNames = 0
for (const entry of entries.filter((candidate) => NAME_KINDS.includes(candidate.kind) && (candidate.kind === 'person' ? candidate.forms.length > 1 : !unspaced))) {
  const before = entry.forms.filter((form) => isPrintedBeforeOtherNames(fullText, form, entry, personOf, unspaced))
  if (before.length === 0 || (before.length === entry.forms.length && entry.kind === 'person')) continue
  entry.forms = entry.forms.filter((form) => !before.includes(form))
  entry.dropped = [...(entry.dropped ?? []), ...before]
  formsDropped += before.length
  titlesBeforeNames += before.length
  if (entry.forms.length === 0) { entry.kind = 'a title written before names'; continue }
  if (!entry.forms.includes(entry.label)) entry.label = entry.forms[0]
}

// A given name printed alone that the entry of a full name holds ("Jim" of "Jim Marston") is read on excerpts from
// all over the book: where the book gives it to more than one person (a son named after his father), it is held
// apart from the full name as an entry of its own, as a first name two men share is in the reading.
const givenNameQuestion = (form, full, excerpts) => [
  `A list of people was made from a book written in ${language}. It took "${form}", printed alone, for ${full}.`,
  ...excerpts.map((excerpt, index) => `Excerpt ${index + 1}: ${excerpt}`),
  `Does every excerpt use "${form}" for the same one person, ${full}? Or does the book use "${form}" for more than one person?`,
  'Answer with JSON only: {"people": "one" | "several"}',
].join('\n')
let givenNamesHeldApart = 0
if (!caseless) {
  const givenChecks = givenNamesOfFullNames(entries)
  const givenVerdicts = await mapWithConcurrency(givenChecks, concurrency, async ({ entry, form, full }) => {
    const longer = entry.forms.filter((other) => other !== form && other.includes(form))
    const excerpts = excerptsOf(unitTexts, [form], { limit: 6, spread: true, notNames: longer })
    if (excerpts.length < 2) return false
    const question = givenNameQuestion(form, full, excerpts)
    const reply = await decide(question, 60, 'low', (text) => answerField(text, 'people', ['one', 'several']))
    return answerField(reply, 'people', ['one', 'several']) === 'several'
  })
  for (const [index, { entry, form }] of givenChecks.entries()) {
    if (!givenVerdicts[index]) continue
    entry.forms = entry.forms.filter((other) => other !== form)
    if (!entry.forms.includes(entry.label)) entry.label = entry.forms[0]
    entries.push({ label: form, forms: [form], kind: 'person', kindShare: 1, votes: { person: 1 }, mentions: 1, own: true, notName: 0 })
    givenNamesHeldApart += 1
  }
}

// The forms of one man the reading gave to several entries are joined, and a form of address before a longer
// name goes to that name's entry.
const peopleJoined = caseless ? 0 : joinSplitPeople(entries)
const addressedAdded = caseless ? 0 : addAddressedForms(entries, fullText)

// The capital-letter miner as a second source, in a script with capitals.
// Never resurrect forms already rejected or dropped in Stage 2 (e.g. demonyms "Spartan", "Athenian"),
// and classify mined candidates with effort: 'low' so edge-case demonyms/titles get careful judgement.
let minerAdded = 0
if (!caseless) {
  const known = new Map(entries.filter((entry) => NAME_KINDS.includes(entry.kind)).flatMap((entry) => entry.forms.map((form) => [form, entry])))
  stage2FormsPool = [...known.keys()]
  const blocked = blockedMinerForms(entries)
  const minerTitles = !unspaced ? titlesBeforePeople(fullText, entries) : new Set()
  const minerDroppedTitles = new Set(
    titles.forms.flatMap((form) => [form, ...formsWithoutLeadingWords(form)].map((item) => item.toLocaleLowerCase())),
  )
  const mined = mineNames(units.map((unit) => ({ book: unit.book, unit: unit.address, text: unit.text }))).filter((candidate) => candidate.total >= 3 && !blocked.has(candidate.form))
  const minedDecisions = await decideKindsBatched(
    mined.map((candidate) => ({ candidate, label: candidate.form, forms: [candidate.form] })),
    { effort: 'low', fallback: ({ candidate }) => kindOf(candidate.form, [candidate.form], 'low') },
  )
  for (const [index, candidate] of mined.entries()) {
    const decided = minedDecisions[index]
    if (!decided || !NAME_KINDS.includes(decided.kind)) { blocked.add(candidate.form); continue }
    if (decided.kind === 'person' && !unspaced) {
      if (isBareKinshipOrPossessivePersonDescription(candidate.form)) { blocked.add(candidate.form); continue }
      if (!candidate.form.includes(' ') && isPrintedBeforeOtherNames(fullText, candidate.form, null, personOf, false)) { blocked.add(candidate.form); continue }
      if (
        !isPrintedAfterTitleStandalone(fullText, candidate.form, minerTitles, [...known.keys()])
        && isStandaloneTitleForm(candidate.form, { titles: minerTitles, droppedTitles: minerDroppedTitles, fullText })
      ) {
        blocked.add(candidate.form)
        continue
      }
    }
    const owner = resolveMinerOwner(candidate.form, decided.full, decided.kind, known)
    if (owner && owner.kind === decided.kind) {
      if (!owner.forms.includes(candidate.form)) owner.forms.push(candidate.form)
    } else {
      entries.push({ label: candidate.form, forms: [candidate.form], kind: decided.kind, kindShare: 1, votes: { [decided.kind]: 1 }, mentions: candidate.total, own: false, mined: true })
    }
    const target = owner && owner.kind === decided.kind ? owner : entries.at(-1)
    known.set(candidate.form, target)
    blocked.add(candidate.form)
    minerAdded += 1
  }
}

// A title in the plural for the people who hold it ("the two Honourables" beside "the Honourable Frank Haughton")
// is no name of a group, place or event, whether the reading or the capital-letter miner found it.
let titlesInThePlural = 0
if (!unspaced && !caseless) {
  for (const entry of entries.filter((candidate) => NAME_KINDS.includes(candidate.kind) && candidate.kind !== 'person')) {
    const plural = entry.forms.filter((form) => isTitleInThePlural(fullText, form, personOf))
    if (plural.length === 0) continue
    entry.forms = entry.forms.filter((form) => !plural.includes(form))
    entry.dropped = [...(entry.dropped ?? []), ...plural]
    formsDropped += plural.length
    titlesInThePlural += plural.length
    if (entry.forms.length === 0) { entry.kind = 'a title in the plural'; continue }
    if (!entry.forms.includes(entry.label)) entry.label = entry.forms[0]
  }
}
stage('entries')
console.log(`${workId}: ${entries.length} entries from ${mentions.length} names; ${kindsDecided} kinds decided on excerpts; ${afterTitles} people of one word printed after a title; ${titles.out} titles on their own of ${titles.sorted} people's forms sorted out; ${commonWords.out} common words of ${commonWords.sorted} other forms sorted out; ${titlesBeforeNames} titles printed before other names; ${titlesInThePlural} titles in the plural; ${givenNamesHeldApart} given names of several people held apart; ${peopleJoined} entries of one man joined, ${addressedAdded} forms with a form of address added; ${formsDropped} forms taken out of entries; ${minerAdded} names added from the capital-letter miner; ${unreadable} passages unreadable`)

// Where each entry stands, by the rule the reading marks it: the longest form wins, and an entry whose forms the
// text prints only inside a longer name is no entry.
const kept = entries.filter((entry) => NAME_KINDS.includes(entry.kind))
const removed = [
  ...entries.filter((entry) => !NAME_KINDS.includes(entry.kind)).map((entry) => ({ label: entry.label, kind: entry.kind })),
  ...entries.filter((entry) => NAME_KINDS.includes(entry.kind)).flatMap((entry) => (entry.dropped ?? []).map((form) => ({ label: form, kind: `not a name of ${entry.label}` }))),
]
// A phrase the pack does not keep (a saint's name, a ship, a title) that holds a kept form is no mark of that form:
// "Santa María de la Cabeza" is no María. The entry carries the phrases, and reading honours them.
const notKept = [...new Set([
  ...entries.filter((entry) => !NAME_KINDS.includes(entry.kind)).flatMap((entry) => [entry.label, ...entry.forms, ...(entry.dropped ?? [])]),
  ...removed.map((item) => item.label),
])].filter((phrase) => phrase.includes(' '))
for (const entry of kept) {
  const around = notNamesAround(entry.forms, notKept)
  if (around.length > 0) entry.notNames = around
}
const standing = findNameClaims(narrativeBooks, kept.map((entry, index) => ({ key: String(index), label: entry.label, matchNames: entry.forms, ...(entry.notNames ? { notNames: entry.notNames } : {}) })))
const placed = []
for (const [index, entry] of kept.entries()) {
  const found = standing.get(String(index)) ?? []
  if (found.length === 0) removed.push({ label: entry.label, kind: 'printed only inside a longer name' })
  else placed.push({ ...entry, units: found.map((where) => `${where.book}/${where.unit}`) })
}

// ---- 3. identities and places -----------------------------------------------------------------------------------
const identityExclusions = new Set(JSON.parse(readFileSync(join(root, 'server/corpus/identity-exclusions.json'), 'utf8')).exclusions.filter((entry) => entry.workId === workId).map((entry) => entry.form))
const lookupForms = (entry) => [...new Set([entry.label, ...entry.forms])].slice(0, 3)
const yearsText = (item) => (item.born !== undefined || item.died !== undefined ? ` (${item.born ?? '?'}–${item.died ?? '?'})` : '')

// The installed world map, through a running Study, when --api is given.
const api = option('api')
const cookie = api ? readFileSync(option('cookie'), 'utf8').trim() : null
const PLACE_KINDS = /^(City|Landmark|Country|Place|Region|Town)/u
const fold = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()
const mapCache = new LineCache(join(workCache, 'map.jsonl'))
async function mapPlaces(forms) {
  if (!api) return []
  const found = []
  for (const form of forms) {
    const answer = await mapCache.through(`search\n${form}`, async () => {
      const response = await fetch(`${api}/api/search?q=${encodeURIComponent(form)}&kind=map&limit=20`, { headers: { cookie } })
      if (!response.ok) throw new Error(`The map search answered ${response.status}`)
      return (await response.json()).results.map((entry) => ({ title: entry.title, detail: entry.detail, key: entry.key.replace(/^feature:/u, '') }))
    })
    for (const entry of answer.filter((candidate) => fold(candidate.title) === fold(form) && PLACE_KINDS.test(candidate.detail ?? '') && dataSourceOfFeature(candidate.key))) {
      const point = await mapCache.through(`point\n${entry.key}\n${setting.startYear}`, async () => {
        const response = await fetch(`${api}/api/atlas/world/features/${encodeURIComponent(entry.key)}?year=${setting.startYear}`, { headers: { cookie } })
        if (!response.ok) return null
        const { longitude, latitude } = (await response.json()).location ?? {}
        return Number.isFinite(longitude) && Number.isFinite(latitude) ? [longitude, latitude] : null
      })
      if (point && !found.some((known) => known.key === entry.key)) found.push({ ...entry, point })
    }
  }
  return found.slice(0, 3)
}

// A record is shown by its label as the book prints it, when it has one in some language: the book's
// traditional characters rather than the simplified ones of the first language that has a label.
const printedLabel = (item, entry) => Object.values(item.labels ?? {}).find((label) => entry.forms.includes(label)) ?? null

const countryNames = new Map()
async function countryName(qid) {
  if (!qid) return null
  if (!countryNames.has(qid)) {
    const [item] = await wikidata.items([qid], languages)
    countryNames.set(qid, item ? wikidata.describe(item, languages).label : null)
  }
  return countryNames.get(qid)
}

const unitByAddress = new Map(units.map((unit) => [unit.address, unit.text]))
const allPlacedForms = [...new Set(placed.flatMap((entry) => entry.forms))]
function excerptsForPlacedEntry(entry, limit = 4) {
  const otherForms = allPlacedForms.filter((form) => !entry.forms.includes(form))
  const mask = [...new Set([...(entry.notNames ?? []), ...notNamesAround(entry.forms, otherForms)])]
  const attestedItems = (entry.units ?? [])
    .map((address) => {
      const text = unitByAddress.get(address)
      if (!text) return null
      const leadIn = unitLeadIns.get(address)
      const after = unitFollowUps.get(address)
      return leadIn || after ? { text, ...(leadIn ? { leadIn } : {}), ...(after ? { after } : {}) } : text
    })
    .filter(Boolean)
  const picked = attestedItems.length > 0 ? excerptsOf(attestedItems, entry.forms, { limit, spread: true, notNames: mask }) : []
  return picked.length > 0 ? picked : excerptsOf(excerptUnitItems, entry.forms, { limit, spread: true, notNames: entry.notNames })
}

async function chooseRecord(entry, kind, records) {
  const excerpts = excerptsForPlacedEntry(entry, 4)
  if (excerpts.length === 0 || records.length === 0) return null
  const question = buildChooseRecordQuestion({ entry, kind, records, excerpts, language, where })
  const answers = [...records.map((record) => record.id), 'none']
  const reply = await decide(question, 60, 'none', (text) => answerField(text, 'record', answers))
  const chosen = answerField(reply, 'record', answers)
  return chosen && chosen !== 'none' ? records.find((record) => record.id === chosen) : null
}

// The names of every person and place are asked first, many at a time; each entry then reads the kept answers.
// Candidate records are gathered sequentially (keeping Wikidata/map HTTP polite), then `chooseRecord` LLM calls
// run cache-first in batches (with automatic single-entry fallback) and results are applied in original `placed` order.
if (useWikidata && wikidata) {
  const reloaded = wikidataCache.reloadNewLines()
  if (reloaded > 0) console.log(`${workId}: reloaded ${reloaded} shared Wikidata cache entries from ${wikidataCacheConfig.file}`)
  const personForms = placed.filter((entry) => entry.kind === 'person').flatMap(lookupForms)
  const placeForms = placed.filter((entry) => entry.kind === 'place').flatMap(lookupForms)
  if (personForms.length > 0) await wikidata.prefetch('person', personForms, languages)
  if (placeForms.length > 0) await wikidata.prefetch('place', placeForms, languages)
  console.log(`${workId}: Wikidata asked for every person and place, ${Math.round((Date.now() - startedAt.getTime()) / 1000)} s`)
} else {
  console.log(`${workId}: --no-wikidata set; skipping Wikidata prefetch and lookup`)
}
const identityDetails = {}
const lookupTasks = []
const placeItemsByEntry = new Map()
const countryQids = new Set()
if (useWikidata && wikidata) {
  for (const entry of placed) {
    if (entry.kind !== 'place') continue
    const items = await wikidata.places(lookupForms(entry), languages, setting)
    placeItemsByEntry.set(entry, items)
    for (const item of items) if (item.country) countryQids.add(item.country)
  }
  if (countryQids.size > 0) {
    const countryItems = await wikidata.items([...countryQids], languages)
    for (const item of countryItems) countryNames.set(item.qid, wikidata.describe(item, languages).label)
  }
}
for (const entry of placed) {
  if (entry.kind !== 'person' && entry.kind !== 'place') continue
  const forms = lookupForms(entry)
  if (entry.kind === 'person') {
    if (!useWikidata || !wikidata) continue
    if (entry.own) continue
    if (entry.forms.some((form) => identityExclusions.has(form))) continue
    // A record is one of the entry's person only when one of its names is the entry's fullest printed name (its
    // label, or an alias the lookup found it by), or its label is one of the entry's printed forms. A short form
    // ("Mad") finds the records of other people too by their aliases.
    const people = (await wikidata.people(forms, languages, setting)).filter((item) => recordFitsEntry(entry, [...Object.values(item.labels ?? {}), ...item.foundBy], { unspaced, labels: Object.values(item.labels ?? {}) }))
    const records = people.map((item) => {
      const { label, description } = wikidata.describe(item, languages)
      return { id: item.qid, item, text: `${printedLabel(item, entry) ?? label}${description ? `, ${description}` : ''}${yearsText(item)}` }
    })
    if (records.length > 0) lookupTasks.push({ entry, kind: 'person', records })
    continue
  }
  const items = placeItemsByEntry.get(entry) ?? []
  const records = []
  for (const item of items) {
    const { label: describedLabel, description } = wikidata.describe(item, languages)
    const label = printedLabel(item, entry) ?? describedLabel
    const country = await countryName(item.country)
    const years = item.inception !== undefined || item.dissolved !== undefined ? `, ${item.inception ?? '?'}–${item.dissolved ?? ''}` : ''
    const spatialRole = spatialRoleOfItem(item)
    records.push({ id: item.qid, point: item.point, featureId: `wikidata:${item.qid}`, source: 'wikidata', qid: item.qid, spatialRole, approximate: isApproximateRole(spatialRole), text: `${label}${description ? `, ${description}` : ''}${country ? `, ${country}` : ''}${years} (${item.point[1].toFixed(2)}, ${item.point[0].toFixed(2)})` })
  }
  for (const [index, entryOnMap] of (await mapPlaces(forms)).entries()) {
    const spatialRole = mapPlaceSpatialRole(entryOnMap)
    records.push({ id: `M${index + 1}`, point: entryOnMap.point, featureId: entryOnMap.key, source: dataSourceOfFeature(entryOnMap.key), spatialRole, approximate: isApproximateRole(spatialRole), text: `${entryOnMap.title}, ${entryOnMap.detail} (${entryOnMap.point[1].toFixed(2)}, ${entryOnMap.point[0].toFixed(2)})` })
  }
  if (records.length > 0) lookupTasks.push({ entry, kind: 'place', records })
}
const { results: chosenRecords, stats: recordStats } = await runBatchedRecordChoices(lookupTasks, {
  getExcerpts: ({ entry }) => excerptsForPlacedEntry(entry, 4),
  decisions,
  model,
  language,
  where,
  concurrency,
  batchSize: RECORD_BATCH,
  askBatch: (question, maxTokens) => ask('name-read', model, question, maxTokens, 'none'),
  fallback: ({ entry, kind, records }) => chooseRecord(entry, kind, records),
  onProgress: (looked, total) => {
    if (looked % 50 === 0 || looked === total) {
      console.log(`${workId}: looked up ${looked} of ${total} people and places, ${Math.round((Date.now() - startedAt.getTime()) / 1000)} s`)
    }
  },
})
if (recordStats.total > 0) {
  console.log(`${workId}: record disambiguation: ${recordStats.total} total (${recordStats.cachedHits} cached, ${recordStats.batchedHits} batched in ${recordStats.batchCalls} calls, ${recordStats.fallbackCount} single fallbacks, ${recordStats.noExcerptCount} no-excerpt)`)
}
for (const [index, { entry, kind }] of lookupTasks.entries()) {
  const chosen = chosenRecords[index]
  if (!chosen) continue
  if (kind === 'person') {
    entry.identity = { qid: chosen.id }
    identityDetails[chosen.id] = chosen.text
    const reaches = (chosen.item.born ?? Number.NEGATIVE_INFINITY) <= setting.endYear && (chosen.item.died ?? Number.POSITIVE_INFINITY) >= setting.startYear
    entry.confidence = reaches ? 'high' : 'medium'
    entry.rule = 'a model read excerpts from all over the book and chose this Wikidata person among those of the printed name'
  } else {
    entry.point = { lon: chosen.point[0], lat: chosen.point[1], featureId: chosen.featureId, source: chosen.source }
    if (chosen.qid) entry.identity = { qid: chosen.qid }
    if (chosen.spatialRole) entry.spatialRole = chosen.spatialRole
    if (chosen.approximate) entry.approximate = true
    identityDetails[chosen.featureId] = chosen.text
    entry.confidence = 'medium'
    entry.rule = 'a model read excerpts from all over the book and chose this location among the places of the printed name'
  }
}
stage('identities and places')
console.log(`${workId}: ${decisionReplies.retried} decision replies empty or unreadable and asked again with more room, ${decisionReplies.unreadable} of them unreadable after every try`)

// ---- the pack ---------------------------------------------------------------------------------------------------
const builtAt = startedAt.toISOString().slice(0, 10)
const keys = new Set()
const packEntry = (entry) => ({
  key: uniqueNameKey(entry.label, keys),
  label: entry.label,
  matchNames: entry.forms,
  ...(entry.notNames ? { notNames: entry.notNames } : {}),
  units: entry.units,
  kind: entry.kind,
  ...(entry.identity ? { identity: entry.identity } : {}),
  ...(entry.point ? { point: entry.point } : {}),
  ...(entry.kind === 'place' && entry.spatialRole ? { spatialRole: entry.spatialRole } : {}),
  ...(entry.kind === 'place' && entry.approximate ? { approximate: true } : {}),
  confidence: entry.confidence ?? 'none',
  rule: entry.rule ?? (entry.mined ? 'found by its capital letters; a model read excerpts and gave its kind' : 'named in the text; a model read the passages and gave its kind'),
})
const ordered = [...placed].sort((left, right) => right.units.length - left.units.length || left.label.localeCompare(right.label))
const lists = Object.fromEntries(Object.entries(NAME_PACK_LISTS).map(([list, kind]) => [list, ordered.filter((entry) => entry.kind === kind).map(packEntry)]))
const filtered = withoutExcluded({ workId, ...lists })
const used = new Set()
for (const entry of [...filtered.people, ...filtered.places]) {
  if (entry.identity) used.add('wikidata')
  if (entry.point) used.add(entry.point.source)
}
const pack = {
  format: NAME_PACK_FORMAT_V3,
  workId,
  editionId: edition.id,
  builder: NAME_PACK_BUILDER_V3,
  model: { id: model, via },
  data: packDataSources(used, builtAt),
  builtAt,
  setting,
  paratextExcluded: true,
  counts: {
    people: filtered.people.length,
    places: filtered.places.length,
    events: filtered.events.length,
    groups: filtered.groups.length,
    identified: filtered.people.filter((entry) => entry.identity).length,
    located: filtered.places.filter((entry) => entry.point).length,
  },
  quality: null,
  people: filtered.people,
  places: filtered.places,
  events: filtered.events,
  groups: filtered.groups,
  removed,
}

// ---- 4. quality -----------------------------------------------------------------------------------------------
const chapterSpecs = narrativeBooks.map((book) => ({ slug: book.slug, title: book.title, paratext: book.paratext, length: book.units.reduce((total, unit) => total + unit.text.length, 0) }))
let chapterSlugs
try {
  chapterSlugs = measuredChapters(chapterSpecs)
} catch {
  // Single- or two-division works (e.g. Sallust's Catiline + Jugurtha) still measure every non-empty narrative division.
  chapterSlugs = chapterSpecs.filter((chapter) => chapter.length > 0).map((chapter) => chapter.slug)
}
const referenceQuestion = (passage) => buildReferenceQuestion(passage, { language })

async function referenceNames(text, depth = 0) {
  const question = referenceQuestion(text)
  const reply = await checks.through(questionKey(checkModel, question), () => ask('name-check', checkModel, question, 4000))
  const parsedReply = replyObject(reply)
  if (!parsedReply || !Array.isArray(parsedReply.people) || !Array.isArray(parsedReply.places)) {
    if (depth >= 3 || text.length < 300) return []
    const cut = Math.floor(text.length / 2)
    return [...await referenceNames(text.slice(0, cut), depth + 1), ...await referenceNames(text.slice(cut), depth + 1)]
  }
  // The same reader of names as the build's, so a name is taken only when the passage prints it.
  const asNames = (list, kind) => list.map((item) => (Array.isArray(item) ? [item[0], kind, item[1]] : [item?.name ?? item?.form, kind, item?.full]))
  return namesInReply(JSON.stringify({ names: [...asNames(parsedReply.people, 'person'), ...asNames(parsedReply.places, 'place')] }), text, { caseless }) ?? []
}

const chapterUnits = units.filter((unit) => chapterSlugs.includes(unit.book))
const referencePassages = readingPassages(chapterUnits, PASSAGE_LIMIT)
const referenceMentionBatches = await mapWithConcurrency(referencePassages, concurrency, (passage) => referenceNames(passage.text))
const referenceMentions = referenceMentionBatches.flat()
const allPackEntries = Object.keys(NAME_PACK_LISTS).flatMap((list) => pack[list])
const packForms = new Set(allPackEntries.flatMap((entry) => entry.matchNames))
const packFormsList = [...packForms]
const normalizedPackForms = new Set(packFormsList.map((form) => form.replace(/[’‘]/gu, '\'')))
const bookTitles = !caseless && !unspaced ? titlesBeforePeople(fullText, placed) : new Set()
const droppedTitleForms = new Set(
  titles.forms.flatMap((form) => [form, ...formsWithoutLeadingWords(form)].map((item) => item.toLocaleLowerCase())),
)
const reference = gatherEntries(referenceMentions).filter((entry) => {
  if (caseless) return true
  if (entry.forms.some((form) => normalizedPackForms.has(form.replace(/[’‘]/gu, '\'')))) return true
  if (entry.kind === 'person' && entry.forms.every(isBareKinshipOrPossessivePersonDescription)) return false
  if (entry.forms.every(isBarePossessiveGenericPlaceDescription)) return false
  if (entry.forms.every(isBareCardinalDirection)) return false
  if (entry.kind === 'person' && entry.forms.every((form) => isStandaloneTitleForm(form, { titles: bookTitles, droppedTitles: droppedTitleForms, fullText }))) return false
  return true
})
const printedCounts = new Map()
const printedTimes = (form) => {
  if (!printedCounts.has(form)) {
    const normalized = form.replace(/[’‘]/gu, '\'')
    if (normalizedPackForms.has(normalized)) {
      printedCounts.set(form, timesFormIsPrinted(fullText, form, 3))
    } else {
      // Align coverage with longest-match attestation: a form printed ONLY inside longer forms already held
      // in the pack ("Urien" inside "Owain the son of Urien", "Harry" inside "Harry Shelton" / "King Harry")
      // is already annotated at reading time and cannot stand as a separate recurring uncovered name.
      const longerInPack = notNamesAround([form], packFormsList)
      printedCounts.set(form, longerInPack.length > 0 ? timesFormIsPrintedOutside(fullText, form, longerInPack, 3) : timesFormIsPrinted(fullText, form, 3))
    }
  }
  return printedCounts.get(form)
}
const initialCoverage = packCoverage(reference, packForms, printedTimes, { titles: bookTitles })
const { reference: verifiedReference, rejected: referenceRejected } = await filterMissedReferenceEntries(reference, initialCoverage.missed, {
  getExcerpts: (entry) => selectStage2KindExcerpts(
    excerptUnitItems,
    entry.forms,
    packFormsList.filter((form) => !entry.forms.includes(form)),
    { limit: 4 },
  ),
  verifyEntry: async (entry, excerpts) => {
    const question = buildReferenceVerifyQuestion({
      label: entry.label,
      forms: entry.forms,
      kind: entry.kind,
      excerpts,
      language,
      where,
    })
    const validReply = (text) => Boolean(answerField(text, 'keep', ['yes', 'no']))
    let reply = await checks.through(questionKey(checkModel, `${question}\nthinking: low`), () => ask('name-check', checkModel, question, 220, 'low'))
    if (!validReply(reply)) reply = await checks.through(questionKey(checkModel, `${question}\nthinking: low, more room`), () => ask('name-check', checkModel, question, 5000, 'low'))
    return answerField(reply, 'keep', ['yes', 'no']) !== 'no'
  },
  concurrency,
})
if (referenceRejected.length > 0) {
  console.log(`${workId}: Stage 4 book-wide reference check excluded ${referenceRejected.length} single-passage non-entities: ${referenceRejected.join(', ')}`)
}
const coverage = referenceRejected.length > 0
  ? packCoverage(verifiedReference, packForms, printedTimes, { titles: bookTitles })
  : initialCoverage

const inChapters = entriesInChapters(allPackEntries, chapterSlugs)
const chapterChecks = await mapWithConcurrency(inChapters, concurrency, async (entry) => {
  const otherPackForms = packFormsList.filter((form) => !entry.matchNames.includes(form))
  const excerpts = selectQualityCheckExcerpts(entry, {
    chapterSlugs,
    otherPackForms,
    unitByAddress,
    unitLeadIns,
    unitFollowUps,
    fallbackUnitTexts: excerptUnitItems,
    limit: 4,
  })
  const hasGiven = Boolean(entry.point || entry.identity)
  const given = entry.point ? `Location given: ${identityDetails[entry.point.featureId] ?? `${entry.point.lat}, ${entry.point.lon}`}` : entry.identity ? `Identity given: ${entry.identity.qid}, ${identityDetails[entry.identity.qid] ?? ''}` : 'Identity or location given: none'
  const question = buildQualityCheckQuestion({ entry, given, excerpts, language, where })
  const validReply = (text) => Boolean(answerField(text, 'kind', ['right', 'wrong'])) && (!hasGiven || Boolean(answerField(text, 'identity', ['right', 'wrong'])))
  let reply = await checks.through(questionKey(checkModel, `${question}\nthinking: low`), () => ask('name-check', checkModel, question, 220, 'low'))
  // A judgement that ran out of room while thinking is no verdict: it is asked again with more room.
  if (!validReply(reply)) reply = await checks.through(questionKey(checkModel, `${question}\nthinking: low, more room`), () => ask('name-check', checkModel, question, 5000, 'low'))
  const kindRight = answerField(reply, 'kind', ['right', 'wrong']) === 'right'
  const identityRight = hasGiven ? answerField(reply, 'identity', ['right', 'wrong']) === 'right' : true
  return { entry, given, reply, ok: kindRight && identityRight }
})
const wrong = []
let right = 0
for (const { entry, given, reply, ok } of chapterChecks) {
  if (ok) right += 1
  else wrong.push({ label: entry.label, kind: entry.kind, given, reply: String(reply).slice(0, 300) })
}
const correctness = inChapters.length === 0 ? null : right / inChapters.length
stage('quality')

const share = (value) => (value === null ? null : Math.floor(value * 10_000) / 10_000)
const chapterSpanNote = narrativeBooks.length < 3
  ? `all ${narrativeBooks.length} narrative chapter${narrativeBooks.length === 1 ? '' : 's'}`
  : 'three chapters (start, middle, end)'
pack.quality = {
  method: `An independent reading of ${chapterSpanNote} by ${checkModel} via ${via}, which never saw the pack, listed every person and place they name; coverage is the share of those names the work prints three or more times that the pack holds, and correctness the share of the pack's entries in those chapters that ${checkModel} judged right in kind and in identity or location on excerpts.`,
  chapters: chapterSlugs,
  ...(narrativeBooks.length < 3 ? { narrativeChapters: narrativeBooks.length } : {}),
  reference: { names: coverage.names, recurring: coverage.recurring },
  coverage: share(coverage.coverage),
  correctness: share(correctness),
  checkedEntries: inChapters.length,
}

const writeDiagnostics = () => {
  const report = { workId, chapters: chapterSlugs, coverage: pack.quality.coverage, correctness: pack.quality.correctness, recurring: coverage.recurring, missed: coverage.missed, checkedEntries: inChapters.length, wrong, counts: pack.counts, unreadable, decisionReplies, stages }
  writeFileSync(join(workCache, 'quality.json'), `${JSON.stringify(report, null, 1)}\n`)
  const encoded = `${JSON.stringify(pack, null, 1)}\n`
  writeFileSync(join(workCache, `${workId}.names.json`), encoded)
  return encoded
}

// Fail fast right after Stage 4 quality BEFORE running Stage 5 relations if coverage or correctness fails thresholds.
const gateProblems = qualityGateProblems(pack.quality, { thresholds: NAME_PACK_THRESHOLDS })
console.log(`${workId}: ${JSON.stringify(pack.counts)}`)
console.log(`${workId}: coverage ${pack.quality.coverage} of ${coverage.recurring} recurring names (missed: ${coverage.missed.slice(0, 30).join(', ')}), correctness ${pack.quality.correctness} of ${inChapters.length} entries`)
if (gateProblems.length > 0) {
  writeDiagnostics()
  const total = Math.round((Date.now() - startedAt.getTime()) / 1000)
  recordTime('below the thresholds or not whole')
  console.error(`${workId}: Stage 4 quality gate failed (${gateProblems.join('; ')}); skipping Stage 5 relations. Thresholds: coverage ${NAME_PACK_THRESHOLDS.coverage}, correctness ${NAME_PACK_THRESHOLDS.correctness}. The pack and its quality report are in ${workCache}. ${total} s.`)
  process.exit(1)
}

// ---- 5. person–place relations (v3 P10 contextual sliding windows by default; disable with --no-relations) ----
if (withRelations) {
  if (relationsMode !== 'pair' && narrativeBooks.length > 0) {
    const relationsCache = new LineCache(join(workCache, 'relations-p10.jsonl'))
    const { relations, stats } = await extractContextualRelationsWithLlm(narrativeBooks, pack.people, pack.places, {
      ask: (prompt, maxTokens) => ask('name-relations', model, prompt, maxTokens, 'none'),
      model,
      cache: relationsCache,
      language,
      setting,
      workTitle: work.title,
      verify: verifyRelations,
      enableThinking: false,
      verifyEnableThinking: false,
      concurrency,
      onProgress: ({ stage: relStage, done, total, cachedHits, llmCalls }) => {
        if (done === total || done % 10 === 0) console.log(`${workId}: relations ${relStage} ${done}/${total} (${cachedHits} cached, ${llmCalls} LLM calls)`)
      },
    })
    pack.relations = relations
    pack.counts.relations = relations.length
    stage('relations')
    console.log(`${workId}: ${relations.length} person–place relations via ${stats.mode} (${stats.activeWindows}/${stats.totalWindows} windows, ${stats.skippedZeroPlaceWindows} zero-place skipped, ${stats.cachedHits} cached, ${stats.llmCalls} LLM calls, ${stats.fallbackCount} fallbacks)`)
  } else {
    const candidates = extractCoOccurrences(narrativeBooks, pack.people, pack.places)
    const relationsCache = new LineCache(join(workCache, 'relations.jsonl'))
    const { relations, stats } = await classifyRelationsWithLlm(candidates, {
      ask: (prompt, maxTokens) => ask('name-relations', model, prompt, maxTokens, 'none'),
      model,
      cache: relationsCache,
      language,
      setting,
      batchSize,
      concurrency,
      onProgress: ({ done, total, cachedHits, llmCalls }) => {
        if (done === total || done % (batchSize * 5) === 0) console.log(`${workId}: relations ${done}/${total} uncached (${cachedHits} cached, ${llmCalls} LLM calls)`)
      },
    })
    pack.relations = relations
    pack.counts.relations = relations.length
    stage('relations')
    console.log(`${workId}: ${relations.length} person–place relations via legacy pair mode (${stats.cachedHits} cached, ${stats.llmCalls} LLM calls, ${stats.fallbackCount} deterministic fallbacks)`)
  }
}

const encoded = writeDiagnostics()
if (withRelations) console.log(`${workId}: ${JSON.stringify(pack.counts)}`)

const problems = validatePack(pack)
const total = Math.round((Date.now() - startedAt.getTime()) / 1000)
if (problems.length > 0) {
  recordTime('below the thresholds or not whole')
  console.error(`${workId}: the pack is not released (${problems.join('; ')}). Thresholds: coverage ${NAME_PACK_THRESHOLDS.coverage}, correctness ${NAME_PACK_THRESHOLDS.correctness}. The pack and its quality report are in ${workCache}. ${total} s.`)
  process.exit(1)
}
mkdirSync(outDir, { recursive: true })
const out = join(outDir, `${workId}.names.json`)
const tmpOut = `${out}.tmp.${process.pid}`
writeFileSync(tmpOut, encoded)
renameSync(tmpOut, out)
recordTime('released')
console.log(`${workId}: written to ${out} in ${total} s`)
if (resolve(outDir) === resolve(defaultOutDir) && !flag('no-pin')) {
  console.log(`${pinWorkNames(builtAt).length} packs pinned for release names-${builtAt}`)
}
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main()
}
