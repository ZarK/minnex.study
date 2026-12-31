// The Library's subjects, and the works that gather several catalog resources under one
// title. Each catalog resource (server/resource-catalog.mjs) names either its `category` or
// the `work` it belongs to, whose category it then shares: every translation of a scripture
// and the people-and-places data made for it sit together on one shelf. The Library groups
// by these records alone, so shared screens never carry a list of titles, and a later
// tradition, epic, or map pack only needs its own record here.
//
// Labels and descriptions are defined once, here, and travel with each resource in
// GET /api/resources (see describeResourcePlacement).

export const RESOURCE_CATEGORIES = Object.freeze([
  {
    id: 'religions-and-scriptures',
    label: 'Religions and scriptures',
    description: 'Sacred texts of the world’s faiths, in the languages they were first written in and in translation.',
  },
  {
    id: 'classical',
    label: 'Classical',
    description: 'Epics, histories, and poetry from the ancient world that every later age kept reading.',
  },
  {
    id: 'myths-and-sagas',
    label: 'Myths and sagas',
    description: 'Gods, heroes, and legends that peoples told and retold about their world.',
  },
  {
    id: 'historical-novels',
    label: 'Historical novels',
    description: 'Stories set in real times and places, to read alongside the map.',
  },
  {
    id: 'histories-and-chronicles',
    label: 'Histories and chronicles',
    description: 'Accounts of real reigns, wars, and peoples, written by those who lived through them or soon after.',
  },
  {
    id: 'travels-and-expeditions',
    label: 'Travels and expeditions',
    description: 'Journeys told by the travellers who made them, with the places along the way.',
  },
  {
    // Where a book whose catalog entry names no subject still shows; the shipped catalog names
    // one for each (tests/resource-categories.test.mjs).
    id: 'other-books',
    label: 'Other books',
    description: 'More to read and search offline.',
  },
  {
    id: 'maps',
    label: 'Maps',
    description: 'Historical maps for the atlas: map data kept on this device, and online maps that need a connection.',
  },
].map((category, order) => Object.freeze({ ...category, order })))

// A work is one title that arrives as several resources: its editions (one per translation
// or source text) and its companions, the people-and-places data made for it.
export const RESOURCE_WORKS = Object.freeze([
  { id: 'bible', title: 'The Bible', category: 'religions-and-scriptures' },
  { id: 'odyssey', title: 'The Odyssey', category: 'classical' },
  // A book that comes as several resources (translations and/or originals, each its own download) is one row.
  { id: 'bandamanna-saga', title: 'Bandamanna saga', category: 'myths-and-sagas' },
  { id: 'beowulf', title: 'Beowulf', category: 'myths-and-sagas' },
  { id: 'bernal-diaz-conquest-of-new-spain', title: 'The True History of the Conquest of New Spain', category: 'histories-and-chronicles' },
  { id: 'egils-saga', title: 'Egils saga', category: 'myths-and-sagas' },
  { id: 'eiriks-saga-rauda', title: 'Eiríks saga rauða', category: 'travels-and-expeditions' },
  { id: 'eyrbyggja-saga', title: 'Eyrbyggja saga', category: 'myths-and-sagas' },
  { id: 'faereyinga-saga', title: 'Færeyinga saga', category: 'myths-and-sagas' },
  { id: 'frithiofs-saga', title: 'Friðþjófs saga', category: 'myths-and-sagas' },
  { id: 'gisla-saga', title: 'Gísla saga Súrssonar', category: 'myths-and-sagas' },
  { id: 'grettis-saga', title: 'Grettis saga', category: 'myths-and-sagas' },
  { id: 'gunnlaugs-saga', title: 'Gunnlaugs saga ormstungu', category: 'myths-and-sagas' },
  { id: 'haensna-thoris-saga', title: 'Hænsna-Þóris saga', category: 'myths-and-sagas' },
  { id: 'havardar-saga', title: 'Hávarðar saga Ísfirðings', category: 'myths-and-sagas' },
  { id: 'heidarviga-saga', title: 'Heiðarvíga saga', category: 'myths-and-sagas' },
  { id: 'heimskringla', title: 'Heimskringla', category: 'myths-and-sagas' },
  { id: 'herodotus-histories', title: 'Herodotus, The Histories', category: 'classical' },
  { id: 'iliad', title: 'Homer, The Iliad', category: 'classical' },
  { id: 'isabella-orsini', title: 'Isabella Orsini', category: 'historical-novels' },
  { id: 'josephus-antiquities', title: 'Josephus, Antiquities of the Jews', category: 'classical' },
  { id: 'josephus-jewish-war', title: 'Josephus, The Wars of the Jews', category: 'classical' },
  { id: 'kalevala', title: 'The Kalevala', category: 'myths-and-sagas' },
  { id: 'kormaks-saga', title: 'Kormáks saga', category: 'myths-and-sagas' },
  { id: 'laxdaela-saga', title: 'Laxdæla saga', category: 'myths-and-sagas' },
  { id: 'les-compagnons-de-jehu', title: 'The Companions of Jehu', category: 'historical-novels' },
  { id: 'lusiads', title: 'The Lusiads', category: 'travels-and-expeditions' },
  { id: 'nibelungenlied', title: 'The Nibelungenlied', category: 'myths-and-sagas' },
  { id: 'njals-saga', title: 'Njáls saga', category: 'myths-and-sagas' },
  { id: 'norse-eddas', title: 'The Norse Eddas', category: 'myths-and-sagas' },
  { id: 'orkneyinga-saga', title: 'Orkneyinga Saga', category: 'myths-and-sagas' },
  { id: 'pausanias-description-of-greece', title: 'Pausanias, Description of Greece', category: 'classical' },
  { id: 'quo-vadis', title: 'Quo Vadis', category: 'historical-novels' },
  { id: 'strabo-geography', title: 'Strabo, The Geography', category: 'classical' },
  { id: 'the-black-tulip', title: 'The Black Tulip', category: 'historical-novels' },
  { id: 'viga-glums-saga', title: 'Víga-Glúms saga', category: 'myths-and-sagas' },
  { id: 'viglundar-saga', title: 'Víglundar saga', category: 'myths-and-sagas' },
].map((work) => Object.freeze(work)))

const categoriesById = new Map(RESOURCE_CATEGORIES.map((category) => [category.id, category]))
const worksById = new Map(RESOURCE_WORKS.map((work) => [work.id, work]))

// Where a resource sits in the Library: its category (with label, description, and order)
// and, when it is part of a work, that work's id and title. A resource without a known
// category still has a shelf: a map lands among the maps, anything else among the other
// books. tests/resource-categories.test.mjs keeps every shipped resource declared.
export function describeResourcePlacement(resource) {
  const work = resource.work ? worksById.get(resource.work) ?? null : null
  const fallback = resource.kind === 'map' || resource.kind === 'service' ? 'maps' : 'other-books'
  const category = categoriesById.get(work?.category ?? resource.category) ?? categoriesById.get(fallback)
  return {
    category: { ...category },
    work: work ? { id: work.id, title: work.title } : null,
  }
}

// Every way a catalog entry can be misplaced: an unknown category or work, a resource that
// names neither, or one that names a category its work contradicts.
export function findPlacementProblems(catalog) {
  const problems = []
  for (const resource of catalog) {
    if (resource.work !== undefined && !worksById.has(resource.work)) problems.push(`${resource.id} names the unknown work ${resource.work}.`)
    if (resource.category !== undefined && !categoriesById.has(resource.category)) problems.push(`${resource.id} names the unknown category ${resource.category}.`)
    if (resource.work === undefined && resource.category === undefined) problems.push(`${resource.id} names neither a category nor a work.`)
    const work = worksById.get(resource.work)
    if (work && resource.category !== undefined && resource.category !== work.category) {
      problems.push(`${resource.id} is in ${resource.category}, but its work ${work.id} is in ${work.category}.`)
    }
  }
  return problems
}
