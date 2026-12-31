// Fourteen parchment-muted biome washes. One family, not fourteen unrelated
// loud colours: adjacent biomes stay distinguishable, and none matches the
// product accent.

export const RESOLVE_BIOME_FILL_COLORS = Object.freeze({
  'tropical-moist-forest': '#3d7a52',
  'tropical-dry-forest': '#6b8f4a',
  'tropical-conifer-forest': '#4a7d63',
  'temperate-broadleaf-forest': '#5f8a4e',
  'temperate-conifer-forest': '#3f6d58',
  'boreal-forest': '#4a6870',
  'tropical-grassland': '#c4a24a',
  'temperate-grassland': '#b9a04f',
  'flooded-grassland': '#7a9a6a',
  'montane-grassland': '#8f7a4a',
  'tundra': '#9fb0ad',
  'mediterranean-woodland': '#7a8f52',
  'desert': '#d3b276',
  mangrove: '#245a62',
} as const)

export const FALLBACK_BIOME_FILL_COLOR = '#a8a58b'
export const ACCENT_COLORS_THAT_BIOMES_MUST_NOT_MATCH = Object.freeze(['#95421d', '#575ce8'])
