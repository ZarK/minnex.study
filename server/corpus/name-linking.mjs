// From mined names to claims a Work can carry: places the installed map holds, people the Lineage
// names a book prints, and everything else a name in the text with no identity claimed.
//
// Zero-wrong comes before coverage. A name becomes a place only when ALL of these hold: the map
// names it exactly; the book itself uses it as a place (at least two of the words that stand before
// the places the map is sure of stand before it too, so "of" alone never makes "Henry IV" a town);
// and the map's years cover the book's setting, or the countries of the book's sure places leave
// exactly one candidate, or the map holds that country or region once.
// A person gets no identity here: a name found in the text is only a name in the text. Whether it is a
// person of the Lineage records is a second step with its own checks (name-identity.mjs).
// Anything unsure stays unlinked, with its alternatives.
//
// Lookups are injected: the build script supplies the installed map and Lineage, tests supply
// small pinned records.

import { uniqueNameKey } from './name-keys.mjs'
import { followingWords, precedingWords, stripPossessive } from './name-mining.mjs'

const fold = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US')
const PLACE_KINDS = /^(City|Landmark|Country|Place|Region|Town)/u
const LOCATIVE_SHARE = 0.15
const STRICT_SHARE = 0.4
const UNIQUE_SHARE = 0.05
// A place outside the map's sure ones is used as a place by at least this many different locative
// words, each standing before it at least twice ("in Rovan", "to Rovan"): "of" alone stands before men too.
const MIN_LOCATIVE_WORDS = 2
const REGNAL = /\s[IVXLC]{1,6}$/u
const MIN_WORD_HITS = 2
// A country joins the book's footprint with two linked places in it, or this many mentions of them:
// one false place (a tavern named Corinth) must not widen the countries every later place is sought in.
const FOOTPRINT_MENTIONS = 40
// A Wikidata item must be described in at least this many Wikipedias to be the well-known place of its name.
const MIN_SITELINKS = 3
// The share of a name's occurrences that must be followed by words the book's characters are followed by.
const ACTING_SHARE = 0.2
const PERSON_LOCATIVE_LIMIT = 0.1

/** "800 CE – today", "1046 CE – 1055 CE", "Today": the years a map entry covers. */
export function yearsOf(label) {
  if (!label) return null
  const parse = (part) => {
    const text = part.trim()
    if (/^today$/iu.test(text)) return 2026
    const match = text.match(/^(\d+)\s*(BCE|CE)$/u)
    if (!match) return null
    return match[2] === 'BCE' ? 1 - Number(match[1]) : Number(match[1])
  }
  const parts = label.split(/\s[–-]\s/u)
  const from = parse(parts[0])
  const to = parts.length > 1 ? parse(parts[1]) : from
  return from === null ? null : { from, to: to ?? from }
}

const countryOf = (detail) => (detail ?? '').split(' · ')[1] ?? null
const isCountryDetail = (detail) => /^(Country|Region)/u.test(detail ?? '')

// Keys keep the letters of every script (name-keys.mjs), so names without Latin letters stay apart.
const uniqueKey = uniqueNameKey

/**
 * @param {Array<object>} candidates mineNames output
 * @param {Array<{ book: string, unit: string, text: string }>} units
 * @param {{ startYear: number, endYear: number }} setting the years the book is set in
 * @param {{ mapNames: (form: string) => Promise<object[] & { incomplete?: boolean }>, featurePoint: (key: string) => Promise<[number, number] | null>, lineagePeople: (form: string) => Promise<object[]>, wikidataPlaces?: (form: string) => Promise<object[]> }} lookups
 */
export async function linkNames(candidates, units, setting, lookups) {
  const bare = candidates.map((candidate) => ({ ...candidate, form: stripPossessive(candidate.form) }))
  // A lookup that fails is counted, not read as "nothing of that name": the build says how many failed.
  let failedLookups = 0
  const ask = async (call, fallback) => {
    try { return await call() } catch { failedLookups += 1; return fallback }
  }

  // ---- places -------------------------------------------------------------------------------
  const found = []
  const ambiguous = []
  for (const candidate of bare) {
    const answer = await ask(() => lookups.mapNames(candidate.form), [])
    const exact = answer.filter((entry) => fold(entry.title) === fold(candidate.form) && PLACE_KINDS.test(entry.detail ?? ''))
    if (exact.length === 0) continue
    // The map listed only some of its entries of that name: one in the list may not be the only one.
    if (answer.incomplete) { ambiguous.push({ form: candidate.form, alternatives: exact.map((entry) => entry.detail), reason: 'the map holds more entries of that name than it listed' }); continue }
    const inPeriod = exact.filter((entry) => {
      const span = yearsOf(entry.timeLabel)
      return span !== null && entry.timeLabel !== 'Today' && span.from <= setting.endYear && span.to >= setting.startYear
    })
    found.push({ candidate, exact, inPeriod })
  }
  const frame = new Map()
  let frameTotal = 0
  // The sure places teach the book's own way of naming a place: those the map holds once in the years,
  // and the countries it holds once.
  for (const entry of found.filter((item) => item.inPeriod.length === 1 || (item.exact.length === 1 && isCountryDetail(item.exact[0].detail)))) {
    const { counts, total } = precedingWords(units, entry.candidate.form)
    frameTotal += total
    for (const [word, n] of counts) frame.set(word, (frame.get(word) ?? 0) + n)
    // Cities alone say which word the book puts before a town ("in", "en"); countries gather "of" from titles.
  }
  // Words that stand before the book's characters as well ("the son of Marius", "said to Marius") say
  // nothing about a place: the book's most-named names the map does not hold show which they are.
  const mapped = new Set(found.map((item) => item.candidate.form))
  const characterFrame = new Map()
  let characterTotal = 0
  for (const candidate of bare.filter((entry) => !mapped.has(entry.form)).slice(0, 8)) {
    const { counts, total } = precedingWords(units, candidate.form)
    characterTotal += total
    for (const [word, n] of counts) characterFrame.set(word, (characterFrame.get(word) ?? 0) + n)
  }
  const beforeCharacters = new Set([...characterFrame].filter(([, n]) => n >= Math.max(3, characterTotal * 0.03)).map(([word]) => word))
  const locative = new Set([...frame].filter(([word, n]) => n >= Math.max(3, frameTotal * 0.03) && !beforeCharacters.has(word)).map(([word]) => word))
  // How the book uses a name as a place: the share of its occurrences after a locative word, and how many
  // different locative words stand before it often enough to count.
  const locativeUse = (form) => {
    const { counts, total } = precedingWords(units, form)
    let hits = 0
    let words = 0
    for (const [word, n] of counts) {
      if (!locative.has(word)) continue
      hits += n
      if (n >= MIN_WORD_HITS) words += 1
    }
    return { total, share: total > 0 ? hits / total : 0, words }
  }
  const linked = []
  const pending = []
  // Cities the map holds once in the book's years that the book names without a word of place before them
  // ("Genoa and Lucca are now family estates"): taken only in the countries the book's sure places stand in, and
  // only when a model reading the excerpts says it is the book's place.
  const bareNamed = []
  for (const item of found) {
    // A name that ends in a regnal numeral (Henry IV, Louis XIII) is a king, not a place.
    if (REGNAL.test(item.candidate.form)) continue
    const use = locativeUse(item.candidate.form)
    // A city the map holds once in the book's years needs little more; anything else must be used as a place.
    const usedAsPlace = use.total > 0 && use.share >= (item.inPeriod.length === 1 && item.exact.length === 1 ? UNIQUE_SHARE : LOCATIVE_SHARE) && use.words >= 1
    item.usedShare = use.share
    // One word before it is thin: "of" stands before men as well as towns. Such a place stays only if the model, who
    // reads the excerpts, says it is the book's place (scripts/data/build-work-names.mjs).
    item.weak = use.words < MIN_LOCATIVE_WORDS
    // Countries and regions are named without a preposition often; everything else must be used as a place.
    if (!isCountryDetail(item.exact[0].detail) && !usedAsPlace) {
      if (item.inPeriod.length === 1 && item.exact.length === 1) bareNamed.push(item)
      continue
    }
    if (item.inPeriod.length === 1) linked.push({ ...item, pick: item.inPeriod[0], rule: 'one place in the book\'s years' })
    else pending.push(item)
  }
  const footprint = footprintOf(linked)
  // A country the book's sure places do not reach is still the book's when two such cities stand in it.
  const bareByCountry = new Map()
  for (const item of bareNamed) bareByCountry.set(countryOf(item.inPeriod[0].detail), (bareByCountry.get(countryOf(item.inPeriod[0].detail)) ?? 0) + 1)
  for (const item of bareNamed) {
    const country = countryOf(item.inPeriod[0].detail)
    if (footprint.has(country) || (country && bareByCountry.get(country) >= 2)) linked.push({ ...item, weak: true, pick: item.inPeriod[0], rule: 'one place on the map in the book\'s years and countries, named without a word of place; a model reads the excerpts' })
  }
  for (const item of pending) {
    const pool = item.inPeriod.length > 1 ? item.inPeriod : item.exact
    const inFootprint = pool.filter((entry) => footprint.has(countryOf(entry.detail)))
    // A name that is not a city of the book's years is held to a stricter use as a place, or it may be a man.
    const strict = !isCountryDetail(item.exact[0].detail) && item.usedShare < STRICT_SHARE
    if (strict) continue
    if (inFootprint.length === 1) linked.push({ ...item, pick: inFootprint[0], rule: 'one place in the countries the book is set in' })
    // Only a country or region is taken on the strength of its name alone; a city or landmark of that name could be anywhere.
    else if (pool.length === 1 && item.exact.length === 1 && isCountryDetail(item.exact[0].detail)) linked.push({ ...item, pick: pool[0], rule: 'the only place of that name on the map' })
    else ambiguous.push({ form: item.candidate.form, alternatives: pool.map((entry) => entry.detail) })
  }
  const placeForms = new Set(linked.map((item) => item.candidate.form))
  const takenKeys = new Set()
  const places = []
  for (const item of linked) {
    const point = await ask(() => lookups.featurePoint(item.pick.key), null)
    // A place the map cannot put on the map is not offered as one.
    if (!point) continue
    // A country or region is one representative point in its middle, not its extent.
    const approximate = isCountryDetail(item.pick.detail)
    places.push({
      key: uniqueKey(item.candidate.form, takenKeys),
      label: item.candidate.form,
      matchNames: [item.candidate.form],
      point,
      confidence: approximate ? 'low' : 'medium',
      ...(approximate ? { approximate: true } : {}),
      ...(item.weak ? { weak: true } : {}),
      featureId: item.pick.key,
      mapDetail: item.pick.detail,
      rule: item.rule,
      count: item.candidate.total,
    })
  }

  // ---- people -------------------------------------------------------------------------------
  // A name the book uses as a place (in it, at it) that the installed map does not hold is still a place
  // in the text: it keeps its marks and its passages, with no location claimed.
  const unlocated = []
  const rest = []
  for (const candidate of bare) {
    if (placeForms.has(candidate.form)) continue
    const use = REGNAL.test(candidate.form) ? { total: 0, share: 0, words: 0 } : locativeUse(candidate.form)
    if (use.total >= 3 && use.share >= LOCATIVE_SHARE && use.words >= 1 && candidate.nonInitial >= 3 && candidate.units >= 3) {
      unlocated.push(candidate)
      continue
    }
    // Someone is rarely "in" or "at" anywhere by name; a name often used that way is a place.
    if (use.total > 0 && use.share >= PERSON_LOCATIVE_LIMIT) continue
    rest.push(candidate)
  }
  // The wider step: a place of the book that the installed map lacks may be one Wikidata places (CC0), under the
  // same tests. The name must match one Wikidata place exactly; it must stand in a country the book's sure places
  // stand in; it must have been there in the book's years (not founded after them, not gone before them); and it
  // must be the well-known place of that name (described in several Wikipedias), not a hamlet that shares it.
  const takenPlaceKeys = new Set(places.map((place) => place.key))
  const footprintNames = new Set([...footprint].filter(Boolean).map(fold))
  const stillUnlocated = []
  for (const candidate of unlocated) {
    if (!lookups.wikidataPlaces || footprintNames.size === 0) { stillUnlocated.push(candidate); continue }
    const matches = (await ask(() => lookups.wikidataPlaces(candidate.form), [])).filter((entry) => fold(entry.label) === fold(candidate.form)
      && entry.point
      && (entry.country === undefined || footprintNames.has(fold(entry.country)))
      && (entry.inception === undefined || entry.inception <= setting.endYear)
      && (entry.dissolved === undefined || entry.dissolved >= setting.startYear))
    // A country is named to say where the place is; one match in the book's countries is enough, two are a doubt,
    // however well known one of them is.
    if (matches.length === 1 && matches[0].country !== undefined && (matches[0].sitelinks ?? 0) >= MIN_SITELINKS) {
      places.push({ key: uniqueKey(candidate.form, takenPlaceKeys), label: candidate.form, matchNames: [candidate.form], point: matches[0].point, confidence: 'medium', featureId: `wikidata:${matches[0].qid}`, mapDetail: `Wikidata · ${matches[0].country}`, rule: 'one place of that name in Wikidata, in the countries and years of the book', count: candidate.total })
    } else stillUnlocated.push(candidate)
  }
  for (const candidate of stillUnlocated) {
    places.push({ key: uniqueKey(candidate.form, takenPlaceKeys), label: candidate.form, matchNames: [candidate.form], point: null, confidence: 'none', rule: 'used as a place in the text; not on the installed map', count: candidate.total })
  }
  // Honorifics and titles: first words that open many different names in this very book.
  const openers = new Map()
  for (const candidate of rest) {
    const parts = candidate.form.split(' ')
    if (parts.length > 1) openers.set(parts[0], (openers.get(parts[0]) ?? new Set()).add(parts.slice(1).join(' ')))
  }
  // A word that opens many names is a title (Monsieur, Lord) unless the book also names someone by it
  // alone and never writes it in lower case: then it is a given name (Marius Pontmercy, Marius).
  const alone = new Map(rest.map((candidate) => [candidate.form, candidate]))
  const honorifics = new Set([...openers].filter(([word, names]) => names.size >= 3 && (!alone.has(word) || alone.get(word).lower >= 1)).map(([word]) => word))
  // A given name that opens three or more full names in the book, and stands alone less than three times as
  // often as those full names together, belongs to several men (Harald, Magnus): alone it does not say which.
  // The full names stay; a name the book mostly uses alone (Marius) is one person and stays too.
  const sharedGiven = new Set([...openers].filter(([word, tails]) => {
    if (!alone.has(word) || honorifics.has(word) || tails.size < 3) return false
    const fuller = [...tails].reduce((sum, tail) => sum + (alone.get(`${word} ${tail}`)?.total ?? 0), 0)
    return alone.get(word).total < 3 * fuller
  }).map(([word]) => word))
  const people = []
  const skipped = { honorific: 0, sharedGiven: 0, common: 0, thin: 0, quoted: 0 }
  const keep = []
  for (const candidate of rest) {
    if (honorifics.has(candidate.form)) { skipped.honorific += 1; continue }
    if (sharedGiven.has(candidate.form)) { skipped.sharedGiven += 1; continue }
    // Contractions, Roman numerals (a chapter or a regnal number) and short capitals (an initialism) are no one.
    if (/[’']ll$|[’']m$|[’']s$|[’']d$|[’']t$/u.test(candidate.form) || /^[IVXLCDM]+$/u.test(candidate.form) || (/^\p{Lu}+$/u.test(candidate.form) && candidate.form.length <= 4)) { skipped.common += 1; continue }
    if (candidate.nonInitial < 3 || candidate.units < 3) { skipped.thin += 1; continue }
    keep.push(candidate)
  }
  // What a person does in this book: the words that follow the book's most-named characters, less the
  // words that follow its places. A name followed by those words is acting, and is a person.
  const followProfile = new Map()
  let profileTotal = 0
  for (const candidate of [...keep].sort((one, other) => other.total - one.total).slice(0, 8)) {
    const { counts } = followingWords(units, candidate.form)
    for (const [word, n] of counts) { followProfile.set(word, (followProfile.get(word) ?? 0) + n); profileTotal += n }
  }
  const placeFollow = new Map()
  let placeFollowTotal = 0
  for (const place of places.slice(0, 20)) {
    const { counts } = followingWords(units, place.label)
    for (const [word, n] of counts) { placeFollow.set(word, (placeFollow.get(word) ?? 0) + n); placeFollowTotal += n }
  }
  // A word counts as acting when characters are followed by it at least twice as often as places are.
  const acting = new Set([...followProfile].filter(([word, n]) => n >= Math.max(3, profileTotal * 0.02) && n / Math.max(1, profileTotal) >= 2 * ((placeFollow.get(word) ?? 0) / Math.max(1, placeFollowTotal))).map(([word]) => word))
  // Of the times a name is followed by a word, how often that word is one characters are followed by.
  const actingShare = (form) => {
    const { counts, total } = followingWords(units, form)
    const hits = [...counts].filter(([word]) => acting.has(word)).reduce((sum, [, n]) => sum + n, 0)
    return hits >= 2 && total > 0 ? hits / total : 0
  }
  const evidenced = keep.filter((candidate) => {
    return actingShare(candidate.form) >= ACTING_SHARE
  })
  skipped.noEvidence = keep.length - evidenced.length
  // "Mademoiselle Gillenormand" and "Gillenormand" stay two people: the bare surname may be her father, and
  // a second node is less wrong than his passages given to her.
  const taken = new Set(places.map((place) => place.key))
  for (const candidate of evidenced) {
    people.push({
      key: uniqueKey(candidate.form, taken),
      label: candidate.form,
      matchNames: [candidate.form],
      standing: 'named',
      count: candidate.total,
    })
  }
  const claims = keepFormsOnce(places, people)
  return { places: claims.places, people: claims.people, ambiguous, skipped, failedLookups, honorifics: [...honorifics], acting: [...acting], locative: [...locative] }
}

// The countries of the book's linked places of its years that hold two of them, or many mentions of one.
function footprintOf(linked) {
  const byCountry = new Map()
  for (const item of linked) {
    const country = countryOf(item.pick.detail)
    if (!country) continue
    const entry = byCountry.get(country) ?? { forms: new Set(), mentions: 0 }
    entry.forms.add(item.candidate.form)
    entry.mentions += item.candidate.total
    byCountry.set(country, entry)
  }
  return new Set([...byCountry].filter(([, entry]) => entry.forms.size >= 2 || entry.mentions >= FOOTPRINT_MENTIONS).map(([country]) => country))
}

/**
 * A printed form marks one claim only: two claims with one form would both lose it in the reading. The claim
 * the book names more often keeps the form; the other loses it, and goes when it has none left.
 */
export function keepFormsOnce(places, people) {
  const owned = new Set()
  const strip = (claim) => {
    const matchNames = claim.matchNames.filter((form) => !owned.has(form))
    return { ...claim, matchNames }
  }
  const kept = new Map()
  for (const claim of [...places, ...people].sort((one, other) => (other.count ?? 0) - (one.count ?? 0))) {
    const next = strip(claim)
    for (const form of next.matchNames) owned.add(form)
    kept.set(claim, next)
  }
  const survivors = (claims) => claims.map((claim) => kept.get(claim)).filter((claim) => claim.matchNames.length > 0)
  return { places: survivors(places), people: survivors(people) }
}
