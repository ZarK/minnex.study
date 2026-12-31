// The Works of the historical-literature corpus. A Work owns its identity, titles and authorship;
// each of its Editions owns its exact text: language, source format, pinned files and how those
// files map onto the division tree. Work ids are stable and never depend on a translation's title.
//
// Every Work has a file of its own, server/corpus/works/<work id>.mjs, holding its row (WORK) and
// the catalog entry the Library offers it under (RESOURCE, or RESOURCES when its editions download
// apart). works/index.mjs lists those files and is written by scripts/data/write-work-index.mjs,
// whose header says how to add a Work. Nothing here or in the catalog names a single Work.

import * as WORK_FILES from './works/index.mjs'

export const HISTORICAL_LITERATURE_CORPUS_ID = 'historical-literature'

// The Works the corpus held before each had a file of its own keep the places they had, in Reading
// and in the catalog. Every later Work follows them, in the order of its id.
export const FIRST_WORK_IDS = [
  'three-musketeers', 'war-and-peace', 'noli-me-tangere', 'heimskringla', 'orkneyinga-saga', 'volsunga-saga',
  'el-filibusterismo', 'count-of-monte-cristo', 'twenty-years-after', 'vicomte-de-bragelonne', 'les-miserables',
  'robbery-under-arms', 'with-fire-and-sword', 'the-deluge', 'pan-michael', 'three-kingdoms', 'la-reine-margot',
  'la-dame-de-monsoreau', 'les-quarante-cinq', 'le-collier-de-la-reine', 'chevalier-de-maison-rouge',
  'galdos-trafalgar', 'galdos-bailen', 'galdos-zaragoza', 'galdos-cadiz', 'galdos-juan-martin-el-empecinado',
  'galdos-la-batalla-de-los-arapiles', 'galdos-7-de-julio', 'galdos-el-terror-de-1824', 'galdos-zumalacarregui',
  'galdos-mendizabal', 'galdos-luchana', 'galdos-la-estafeta-romantica', 'galdos-vergara', 'mhudi',
  'galdos-montes-de-oca', 'sui-tang-yanyi', 'early-lives-of-charlemagne', 'tacitus-germania',
  'bird-ladys-life-rocky-mountains', 'paa-ski-over-gronland',
]
export const FIRST_RESOURCE_IDS = [
  'three-musketeers', 'war-and-peace', 'noli-me-tangere', 'orkneyinga-saga', 'volsunga-saga', 'heimskringla',
  'count-of-monte-cristo', 'twenty-years-after', 'vicomte-de-bragelonne', 'les-miserables', 'robbery-under-arms',
  'with-fire-and-sword', 'the-deluge', 'pan-michael', 'el-filibusterismo', 'three-kingdoms', 'la-reine-margot',
  'la-dame-de-monsoreau', 'les-quarante-cinq', 'le-collier-de-la-reine', 'chevalier-de-maison-rouge',
  'galdos-trafalgar', 'galdos-bailen', 'galdos-zaragoza', 'galdos-cadiz', 'galdos-juan-martin-el-empecinado',
  'galdos-la-batalla-de-los-arapiles', 'galdos-7-de-julio', 'galdos-el-terror-de-1824', 'galdos-zumalacarregui',
  'galdos-mendizabal', 'galdos-luchana', 'galdos-la-estafeta-romantica', 'galdos-vergara', 'mhudi',
  'galdos-montes-de-oca', 'sui-tang-yanyi', 'early-lives-of-charlemagne', 'tacitus-germania',
  'bird-ladys-life-rocky-mountains', 'paa-ski-over-gronland',
]

function inCatalogOrder(rows, first) {
  const place = new Map(first.map((id, index) => [id, index]))
  const placeOf = (row) => place.get(row.id) ?? first.length
  return [...rows].sort((left, right) => placeOf(left) - placeOf(right) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
}

const workFiles = Object.values(WORK_FILES)
for (const file of workFiles) {
  if (!file.WORK?.id || !(file.RESOURCE ?? file.RESOURCES)) throw new Error(`A Work file exports WORK and RESOURCE${file.WORK?.id ? `: ${file.WORK.id}` : ''}.`)
}

// A catalog update can add a row at start (server/catalog-updates.mjs), so this array stays open.
export const HISTORICAL_LITERATURE_WORKS = inCatalogOrder(workFiles.map((file) => file.WORK), FIRST_WORK_IDS)

/** The catalog entries of the Works, as the Work files give them. */
export const HISTORICAL_LITERATURE_RESOURCES = inCatalogOrder(workFiles.flatMap((file) => file.RESOURCES ?? [file.RESOURCE]), FIRST_RESOURCE_IDS)

export function historicalLiteratureEdition(workId, editionId) {
  return HISTORICAL_LITERATURE_WORKS.find((work) => work.id === workId)?.editions.find((edition) => edition.id === editionId) ?? null
}
