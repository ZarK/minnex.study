// Reviewed name claims for Heimskringla: the people and real places of the sagas, each with the
// exact forms Laing's English prints for them.
//
// The sagas repeat a few names across centuries, so a bare "Olaf", "Harald" or "Earl Hakon" is
// left out on purpose: a form counts only when it can name one person. "Halfdan the Black" and
// "Olaf Haraldson" each name two men in this text, so they are left out too. Identities are recorded by
// Wikidata id (CC0), which also ties a saga's people to the lineage records of their families.
// Places and their coordinates come from the Wikidata place records of the Norse sources; a
// country or large region is a representative point, so its confidence stays low.

import { annotateWithClaims } from './prose-names.mjs'
import {
  isNorseProjectionLanguage,
  loadNorseMultilingualNamesSync,
  norseFormsForEntry,
  normalizeNorseLanguage,
  registerReviewedNames,
} from './work-names.mjs'

export const HEIMSKRINGLA_WORK_ID = 'heimskringla'
export const HEIMSKRINGLA_RESOURCE_ID = 'heimskringla'
export const WIKIDATA_SOURCE = Object.freeze({ id: 'wikidata', label: 'Wikidata', kind: 'gazetteer', rights: 'CC0' })
export const NAME_REVIEW_SOURCE = Object.freeze({ id: 'heimskringla-name-review', label: 'Reviewed names in the Laing translation', kind: 'book' })

const king = 'King of Norway.'
const person = (key, label, qid, matchNames, description) => ({ key, label, qid, standing: 'historical', matchNames, description })

export const HEIMSKRINGLA_PEOPLE = Object.freeze([
  person('harald-fairhair', 'Harald Fairhair', 'Q206123', ['Harald Harfager'], king),
  person('eirik-bloodaxe', 'Eirik Bloodaxe', 'Q213791', ['Eirik Blood-axe', 'Eirik Bloodaxe'], king),
  person('hakon-the-good', 'Hakon the Good', 'Q314477', ['Hakon the Good'], king),
  person('harald-greycloak', 'Harald Greycloak', 'Q182680', ['Harald Grafeld'], king),
  person('olaf-tryggvason', 'Olaf Tryggvason', 'Q213801', ['Olaf Trygvason', 'Olaf Tryggvason'], king),
  person('olaf-the-saint', 'Olaf the Saint', 'Q208331', ['Olaf the Saint', 'Saint Olaf', 'Olaf the Thick'], king),
  person('magnus-the-good', 'Magnus the Good', 'Q310999', ['Magnus the Good', 'Magnus Olafson'], king),
  person('harald-hardrade', 'Harald Hardrade', 'Q203647', ['Harald Hardrade', 'Harald Sigurdson'], king),
  person('olaf-kyrre', 'Olaf Kyrre', 'Q316042', ['Olaf Kyrre'], king),
  person('magnus-barefoot', 'Magnus Barefoot', 'Q311996', ['Magnus Barefoot'], king),
  person('sigurd-the-crusader', 'Sigurd the Crusader', 'Q313005', ['Sigurd the Crusader'], king),
  person('magnus-the-blind', 'Magnus the Blind', 'Q343101', ['Magnus the Blind'], king),
  person('harald-gille', 'Harald Gille', 'Q260543', ['Harald Gille'], king),
  person('hakon-herdebreid', 'Hakon Herdebreid', 'Q316398', ['Hakon Herdebreid'], king),
  person('erling-skakke', 'Erling Skakke', 'Q725219', ['Erling Skakke'], 'Norwegian earl, father of Magnus Erlingson.'),
  person('magnus-erlingson', 'Magnus Erlingson', 'Q350213', ['Magnus Erlingson'], king),
  person('sigurd-slembe', 'Sigurd Slembe', 'Q463505', ['Sigurd Slembe', 'Sigurd Slembidjakn'], 'Claimant to the Norwegian throne.'),
  person('sigurd-syr', 'Sigurd Syr', 'Q3108524', ['Sigurd Syr'], 'Petty king in Ringerike, stepfather of Olaf the Saint.'),
  person('trygve-olafson', 'Trygve Olafson', 'Q2520347', ['Trygve Olafson'], 'Petty king in Viken, father of Olaf Tryggvason.'),
  person('harald-grenske', 'Harald Grenske', 'Q2259303', ['Harald Grenske'], 'Petty king, father of Olaf the Saint.'),
  person('canute-the-great', 'Canute the Great', 'Q134128', ['Canute the Great'], 'King of Denmark and England.'),
  person('harald-gormson', 'Harald Gormson', 'Q201041', ['Harald Gormson'], 'King of Denmark.'),
  person('svein-ulfson', 'Svein Ulfson', 'Q246812', ['Svein Ulfson'], 'King of Denmark.'),
  person('olaf-the-swede', 'Olaf the Swede', 'Q313436', ['Olaf the Swedish', 'Olaf the Swede'], 'King of Sweden.'),
  person('eirik-the-victorious', 'Eirik the Victorious', 'Q318912', ['Eirik the Victorious'], 'King of Sweden.'),
  person('sigrid-the-haughty', 'Sigrid the Haughty', 'Q242746', ['Sigrid the Haughty'], 'Queen in Sweden and Denmark in the sagas.'),
  person('william-the-bastard', 'William the Bastard', 'Q37594', ['William the Bastard'], 'Duke of Normandy, King of England.'),
  person('harald-godwinson', 'Harald Godwinson', 'Q159597', ['Harald Godwinson'], 'King of England.'),
  person('edward-the-good', 'Edward the Good', 'Q130005', ['Edward the Good'], 'King of England.'),
  person('thorer-hund', 'Thorer Hund', 'Q2530678', ['Thorer Hund'], 'Chief in Halogaland, a leader against Olaf the Saint.'),
  person('kalf-arnason', 'Kalf Arnason', 'Q75460', ['Kalf Arnason'], 'Norwegian chief.'),
  person('einar-tambaskelfer', 'Einar Tambaskelfer', 'Q31706', ['Einar Tambaskelfer'], 'Norwegian chief and archer.'),
  person('erling-skjalgson', 'Erling Skjalgson', 'Q936090', ['Erling Skjalgson', 'Erling Skialgson'], 'Chief in Rogaland.'),
])

const place = (key, label, qid, point, confidence, matchNames) => ({ key, label, qid, point, confidence, matchNames })

export const HEIMSKRINGLA_PLACES = Object.freeze([
  place('norway', 'Norway', 'Q20', [10.68, 59.93], 'low', ['Norway']),
  place('england', 'England', 'Q21', [-1, 53], 'low', ['England']),
  place('scotland', 'Scotland', 'Q22', [-5, 57], 'low', ['Scotland']),
  place('ireland', 'Ireland', 'Q27', [-8, 53], 'low', ['Ireland']),
  place('finland', 'Finland', 'Q33', [27, 65], 'low', ['Finland']),
  place('sweden', 'Sweden', 'Q34', [15, 61], 'low', ['Sweden', 'Svithjod']),
  place('denmark', 'Denmark', 'Q35', [10, 56], 'low', ['Denmark']),
  place('iceland', 'Iceland', 'Q189', [-19, 65], 'low', ['Iceland']),
  place('greenland', 'Greenland', 'Q223', [-40, 72], 'low', ['Greenland']),
  place('flanders', 'Flanders', 'Q234', [4.5, 51], 'low', ['Flanders']),
  place('friesland', 'Friesland', 'Q770', [5.8, 53.2], 'low', ['Friesland']),
  place('saxony', 'Duchy of Saxony', 'Q164092', [9.5, 52.5], 'low', ['Saxony', 'Saxland']),
  place('london', 'London', 'Q84', [-0.13, 51.51], 'medium', ['London']),
  place('rome', 'Rome', 'Q220', [12.5, 41.9], 'medium', ['Rome']),
  place('dublin', 'Dublin', 'Q1761', [-6.26, 53.35], 'medium', ['Dublin']),
  place('york', 'York', 'Q42462', [-1.08, 53.95], 'medium', ['York', 'Jorvik']),
  place('trondheim', 'Trondheim', 'Q25804', [10.4, 63.44], 'medium', ['Nidaros']),
  place('trondelag', 'Trøndelag', 'Q50199070', [11, 63.5], 'low', ['Throndhjem']),
  place('bergen', 'Bergen', 'Q26793', [5.32, 60.39], 'medium', ['Bergen']),
  place('stiklestad', 'Stiklestad', 'Q369100', [11.56, 63.8], 'medium', ['Stiklestad']),
  place('uppsala', 'Gamla Uppsala', 'Q433032', [17.64, 59.89], 'medium', ['Upsala']),
  place('sarpsborg', 'Sarpsborg', 'Q10661956', [11.1, 59.3], 'medium', ['Sarpsborg']),
  place('jutland', 'Jutland', 'Q25389', [9.2, 55.63], 'low', ['Jutland']),
  place('shetland', 'Shetland', 'Q47134', [-1.3, 60.4], 'low', ['Hjaltland', 'Shetland']),
  place('orkney', 'Orkney', 'Q100166', [-3, 59], 'low', ['Orkney Islands', 'Orkneys', 'Orkney']),
  place('hebrides', 'Hebrides', 'Q123377', [-7, 58], 'low', ['Hebrides']),
  place('rogaland', 'Rogaland', 'Q50624', [5.7, 59], 'low', ['Rogaland']),
  place('hordaland', 'Hordaland', 'Q50625', [6, 60.3], 'low', ['Hordaland']),
  place('oresund', 'Øresund', 'Q104662', [12.8, 55.8], 'low', ['Eyrarsund']),
  place('gotaland', 'Götaland', 'Q201694', [14.7, 57.6], 'low', ['Gautland', 'West Gotland', 'East Gotland']),
  place('halsingland', 'Hälsingland', 'Q206564', [16.5, 61.5], 'low', ['Helsingjaland']),
  place('varmland', 'Värmland', 'Q211638', [13.3, 59.8], 'low', ['Vermaland']),
  place('jamtland', 'Jämtland', 'Q211661', [14.5, 63.5], 'low', ['Jamtaland']),
  place('halland', 'Halland', 'Q626045', [13, 56.8], 'low', ['Halland']),
  place('caithness', 'Caithness', 'Q864668', [-3.5, 58.4], 'low', ['Caithness']),
  place('sutherland', 'Sutherland', 'Q1061313', [-4, 58.1], 'low', ['Sutherland']),
  place('grenland', 'Grenland', 'Q1545695', [9.7, 59], 'low', ['Grenland']),
  place('hafrsfjord', 'Hafrsfjord', 'Q1303218', [5.65, 58.93], 'medium', ['Hafrsfjord', 'Hafursfjord']),
  place('viken', 'Viken', 'Q1636415', [10.5, 59.33], 'low', ['Viken']),
  place('agder', 'Agder', 'Q2729021', [8, 58.15], 'low', ['Agder']),
  place('oslo', 'Oslo', 'Q585', [10.74, 59.91], 'medium', ['Oslo']),
  place('tonsberg', 'Tønsberg', 'Q10853792', [10.41, 59.27], 'medium', ['Tunsberg', 'Tonsberg']),
  place('faroe-islands', 'Faroe Islands', 'Q4628', [-6.84, 61.97], 'low', ['Faroe Islands', 'Faroes']),
  place('constantinople', 'Constantinople', 'Q16869', [28.98, 41.01], 'medium', ['Constantinople', 'Miklagard']),
  place('halogaland', 'Hålogaland', 'Q2262887', [14, 67], 'low', ['Halogaland', 'Haalogaland']),
  place('sogn', 'Sogn', 'Q975708', [6.8, 61.18], 'low', ['Sogn']),
  place('vestfold', 'Vestfold', 'Q50619', [10.22, 59.31], 'low', ['Vestfold']),
  place('oppland', 'Oppland', 'Q50617', [9.34, 61.41], 'low', ['Uplands', 'Oppland']),
  place('telemark', 'Telemark', 'Q2254', [8.5, 59.33], 'low', ['Thelemark', 'Telemark']),
  place('hedmark', 'Hedmark', 'Q50616', [11.67, 60.83], 'low', ['Hedemark', 'Hedmark']),
  place('romerike', 'Romerike', 'Q1479714', [11.22, 60.1], 'low', ['Raumarike', 'Romerike']),
  place('namdalen', 'Namdalen', 'Q3335462', [12.92, 64.37], 'low', ['Naumudal', 'Namdalen']),
  place('lade', 'Lade', 'Q1020895', [10.45, 63.45], 'medium', ['Hladir', 'Lade']),
  place('hjorungavag', 'Hjørungavåg', 'Q6516968', [6.07, 62.35], 'medium', ['Hjorungavag']),
])

// The Library says this book's names were reviewed, and how many.
registerReviewedNames(HEIMSKRINGLA_WORK_ID, { people: HEIMSKRINGLA_PEOPLE.length, places: HEIMSKRINGLA_PLACES.length })

/**
 * Returns Heimskringla's canonical people and place claims augmented with localized printed forms
 * for Norwegian (`nob`/`nno`), Old Norse (`non`), or Icelandic (`isl`) editions from
 * `reviewed-sources/norse-multilingual-names.json`, keeping identical canonical keys, labels,
 * Wikidata QIDs, place coordinates, and single-person ambiguity guards.
 */
export function heimskringlaClaimsForLanguage(language, { multilingualPack } = {}) {
  const lang = normalizeNorseLanguage(language)
  if (!isNorseProjectionLanguage(lang)) {
    return { people: HEIMSKRINGLA_PEOPLE, places: HEIMSKRINGLA_PLACES }
  }
  const pack = multilingualPack !== undefined ? multilingualPack : loadNorseMultilingualNamesSync()
  const localize = (list, kind) => list.map((claim) => {
    const localized = norseFormsForEntry(pack, {
      qid: claim.qid ?? null,
      workId: HEIMSKRINGLA_WORK_ID,
      key: claim.key,
      label: claim.label,
      matchNames: claim.matchNames,
      kind,
      language: lang,
      // Heimskringla repeats given names (Harald, Olaf, Magnus, Eirik, Hakon, Sigurd) across
      // centuries, so person claims never accept bare single-word forms.
      allowSingleWord: kind !== 'person',
      allowByName: kind !== 'person',
      entityOverridesQid: true,
      decline: true,
    })
    const merged = [...new Set([...claim.matchNames, ...localized])]
    return merged.length === claim.matchNames.length ? claim : { ...claim, matchNames: merged }
  })
  return {
    people: localize(HEIMSKRINGLA_PEOPLE, 'person'),
    places: localize(HEIMSKRINGLA_PLACES, 'place'),
  }
}

export function annotateHeimskringla(parsed, optionsOrLanguage) {
  const rawLang = typeof optionsOrLanguage === 'string'
    ? optionsOrLanguage
    : (optionsOrLanguage?.language ?? parsed?.language ?? parsed?.edition?.language ?? 'eng')
  const options = optionsOrLanguage && typeof optionsOrLanguage === 'object' ? optionsOrLanguage : {}
  const { people, places } = heimskringlaClaimsForLanguage(rawLang, options)
  return annotateWithClaims(parsed, people, places, NAME_REVIEW_SOURCE, () => 'historical figure')
}
