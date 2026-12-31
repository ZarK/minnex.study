// Two fjord-zoom names Natural Earth 10m marine polygons omit. Coordinates are
// Wikidata P625 (CC0) for Q667456 Oslofjord and Q11159210 Drøbak Sound,
// retrieved 2026-08-22. Historical names are not asserted.

export const SOURCED_FJORD_LABELS = [
  {
    type: 'Feature',
    id: 'marine:wikidata:Q667456',
    geometry: { type: 'Point', coordinates: [10.566666666666666, 59.416666666666664] },
    properties: {
      id: 'marine:wikidata:Q667456',
      kind: 'water-name',
      name: 'Oslofjord',
      featureClass: 'fjord',
      scalerank: 6,
      minzoom: 8,
      maxzoom: 24,
    },
  },
  {
    type: 'Feature',
    id: 'marine:wikidata:Q11159210',
    geometry: { type: 'Point', coordinates: [10.61555556, 59.675] },
    properties: {
      id: 'marine:wikidata:Q11159210',
      kind: 'water-name',
      name: 'Drøbak Sound',
      featureClass: 'sound',
      scalerank: 7,
      minzoom: 8,
      maxzoom: 24,
    },
  },
]
