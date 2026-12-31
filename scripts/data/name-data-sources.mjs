// The data sources a names pack may take a location or an identity from, with the rights and credit each one
// asks for (M7 requirement 14), and which of them an entry of the installed world map comes from.

export const NAME_DATA_SOURCES = Object.freeze({
  'reba-cities': {
    id: 'reba-cities',
    version: 'Chandler v3 (10.6084/m9.figshare.2059494.v3), Modelski Ancient v2 (10.6084/m9.figshare.2059497.v2), Modelski Modern v3 (10.6084/m9.figshare.2059500.v3), combination method v1',
    rights: 'CC BY 4.0',
    attribution: 'Reba, M., Reitsma, F. and Seto, K. C. (2016), Spatializing 6,000 years of global urbanization from 3700 BC to AD 2000, Scientific Data 3, 160034. City coordinates selected and matched to the names this text prints.',
    url: 'https://doi.org/10.1038/sdata.2016.34',
  },
  'natural-earth-countries': {
    id: 'natural-earth-countries',
    version: 'Admin 0 countries 1:110m, natural-earth-vector commit 9380cca83db5f9aef52d5e762765100745f84b27',
    rights: 'Public domain',
    attribution: 'Made with Natural Earth.',
    url: 'https://www.naturalearthdata.com/',
  },
  'natural-earth-places': {
    id: 'natural-earth-places',
    version: 'Populated places 1:10m, 5.1.2',
    rights: 'Public domain',
    attribution: 'Made with Natural Earth.',
    url: 'https://www.naturalearthdata.com/',
  },
  wikidata: {
    id: 'wikidata',
    rights: 'CC0 1.0',
    attribution: 'Wikidata contributors.',
    url: 'https://www.wikidata.org/',
  },
})

/** Which data source an entry of the installed world map came from, by the kind of entry; null when none is known. */
export function dataSourceOfFeature(featureId) {
  if (/^settlement:reba:/u.test(featureId)) return 'reba-cities'
  if (/^settlement:ne:/u.test(featureId)) return 'natural-earth-places'
  if (/^(country|region):/u.test(featureId)) return 'natural-earth-countries'
  // settlement:rome is the reviewed settlement claim taken from Wikidata Q220 (P625).
  if (/^(wikidata|landmark):|^settlement:rome$/u.test(featureId)) return 'wikidata'
  return null
}

/** The data list of a pack: each source its entries use, in a fixed order, with Wikidata's version as read on a date. */
export function packDataSources(used, wikidataReadOn) {
  return Object.keys(NAME_DATA_SOURCES).filter((id) => used.has(id)).map((id) => {
    const { version, rights, attribution, url } = NAME_DATA_SOURCES[id]
    return { id, version: id === 'wikidata' ? `items as read on or before ${wikidataReadOn}` : version, rights, attribution, url }
  })
}
