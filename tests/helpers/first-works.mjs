// The shelf tests that name books one by one were written for the Works the corpus first held.
// They read the catalog without the Works added since, so adding a Work never edits them;
// tests/work-catalog.test.mjs holds every Work, first or later, to the rules of the shelf.

import { FIRST_RESOURCE_IDS, FIRST_WORK_IDS, HISTORICAL_LITERATURE_RESOURCES } from '../../server/corpus/historical-literature-works.mjs'
import { releaseResourceCatalog } from '../../server/resource-catalog.mjs'

const laterResourceIds = new Set(HISTORICAL_LITERATURE_RESOURCES.map((resource) => resource.id).filter((id) => !FIRST_RESOURCE_IDS.includes(id)))

/** The release catalog as its first Works fill it. */
export const firstCatalog = releaseResourceCatalog.filter((resource) => !laterResourceIds.has(resource.id))

/** The ids among `ids` that belong to the first Works, in the order given. */
export const amongFirstWorks = (ids) => ids.filter((id) => FIRST_WORK_IDS.includes(id))
