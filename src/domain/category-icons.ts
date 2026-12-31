// Category → icon resolution for every structured vocabulary the app shows
// (design/ICONS.md is the authoritative mapping; this module encodes its tables and
// nothing else). Icons attach to normalized buckets, never raw strings, and never to
// model knowledge at runtime: a value outside these tables resolves to its surface
// default silently — materials → flask-conical, taxa → leaf, landmarks → landmark,
// corpus categories → tag — and a new mapping is added in design/ICONS.md first.
//
// Kept dependency-free on purpose: tests/category-icons.test.mjs imports this module
// directly under Node's type stripping, so only erasable TypeScript syntax may appear.

import type { IconName } from '../components/icons/icon-paths'
import type { NodeKind, RelationshipFamily } from './graph'

export type CategoryIconName = IconName

// ---- Normalization (the match rules from ICONS.md §Data-derived vocabularies) -----------
//
// Raw values are multilingual and messy ("charbon de bois; charcoal", "collagène osseux
// de bison"). Matching runs per `;`-separated segment on lowercased, de-accented text.

export function normalizeCategorySegments(value: string | null | undefined): readonly string[] {
  if (typeof value !== 'string') return []
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(';')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
}

interface TokenBucket {
  icon: CategoryIconName
  tokens: readonly string[]
}

// Within a segment the LONGEST matching token wins (ties resolve to the earlier bucket),
// so "hickory nutshell" is the nut, not the hickory tree, and "charbon de bois" is the
// charcoal, not the wood. Segments resolve in order: the first segment that matches any
// bucket decides, and only when no segment matches does the surface default apply.
function resolveTokenBuckets(value: string | null | undefined, buckets: readonly TokenBucket[], surfaceDefault: CategoryIconName): CategoryIconName {
  for (const segment of normalizeCategorySegments(value)) {
    let bestIcon: CategoryIconName | null = null
    let bestLength = 0
    for (const bucket of buckets) {
      for (const token of bucket.tokens) {
        if (token.length > bestLength && segment.includes(token)) {
          bestIcon = bucket.icon
          bestLength = token.length
        }
      }
    }
    if (bestIcon) return bestIcon
  }
  return surfaceDefault
}

// ---- Materials (radiocarbon `material`) --------------------------------------------------

const MATERIAL_BUCKETS: readonly TokenBucket[] = [
  { icon: 'flame-kindling', tokens: ['charcoal', 'charred', 'soot', 'charbon'] },
  { icon: 'bone', tokens: ['bone', 'collagen', 'cremated', 'calcined', 'skeleton'] },
  { icon: 'tooth', tokens: ['tooth', 'teeth', 'enamel'] },
  { icon: 'antler', tokens: ['antler', 'horn', 'ivory', 'tusk'] },
  { icon: 'trees', tokens: ['wood', 'roundwood', 'waterlogged', 'bois'] },
  { icon: 'shell', tokens: ['shell', 'mussel', 'oyster', 'clam', 'abalone', 'coquillage', 'mollusc'] },
  { icon: 'wheat', tokens: ['grain', 'cereal', 'seed', 'seeds'] },
  { icon: 'acorn', tokens: ['nutshell', 'nut', 'acorn', 'hickory nutshell'] },
  { icon: 'strata', tokens: ['sediment', 'soil', 'peat', 'tephra'] },
  { icon: 'sherd', tokens: ['pottery', 'ceramic', 'residue', 'sherd'] },
  { icon: 'textile', tokens: ['textile', 'cordage', 'sandal', 'twining', 'basketry', 'fiber'] },
  { icon: 'egg', tokens: ['eggshell'] },
  { icon: 'leaf', tokens: ['plant', 'macrofossil', 'leaf', 'bark', 'dung', 'coprolite', 'feces', 'organic'] },
  { icon: 'gem', tokens: ['bead', 'ornament', 'amber'] },
]

export function materialIcon(material: string | null | undefined): CategoryIconName {
  return resolveTokenBuckets(material, MATERIAL_BUCKETS, 'flask-conical')
}

// ---- Taxa and crops (radiocarbon `taxa`) -------------------------------------------------

const TAXA_BUCKETS: readonly TokenBucket[] = [
  { icon: 'maize', tokens: ['maize', 'zea mays'] },
  { icon: 'wheat', tokens: ['rice', 'millet', 'wheat', 'barley', 'oats', 'cereal'] },
  { icon: 'acorn', tokens: ['nutshell', 'hickory nutshell', 'acorn'] },
  { icon: 'trees', tokens: ['oak', 'quercus', 'pinus', 'pine', 'juniper', 'hickory', 'carya', 'mesquite', 'prosopis'] },
  { icon: 'leaf', tokens: ['sagebrush', 'artemisia', 'atriplex', 'yucca', 'rhamnaceae', 'shrub', 'herb'] },
  { icon: 'horse', tokens: ['equus', 'horse'] },
  { icon: 'paw-print', tokens: ['bison', 'deer', 'caribou', 'mammal'] },
  { icon: 'shell', tokens: ['mytilus', 'crassostrea', 'haliotis', 'rangia', 'mussel', 'oyster', 'abalone', 'clam'] },
  { icon: 'fish', tokens: ['whale', 'fish'] },
  { icon: 'user-round', tokens: ['homo sapiens', 'human'] },
  { icon: 'gem', tokens: ['olivella', 'bead'] },
  { icon: 'textile', tokens: ['sandal', 'cordage'] },
]

export function taxonIcon(taxa: string | null | undefined): CategoryIconName {
  return resolveTokenBuckets(taxa, TAXA_BUCKETS, 'leaf')
}

// ---- Landmark classes (Wikidata `instance_of` QIDs) --------------------------------------
//
// The ladder resolves the FIRST matching bucket in this order (ICONS.md); the QID sets
// mirror the doc's buckets and grow only by deliberate edits there. Q9259 (heritage
// designation) is a secondary chip, never the primary icon.

interface QidBucket {
  icon: CategoryIconName
  qids: readonly string[]
}

const LANDMARK_QID_BUCKETS: readonly QidBucket[] = [
  { icon: 'pyramid', qids: ['Q12516'] },
  { icon: 'temple', qids: ['Q44539'] },
  { icon: 'tomb', qids: ['Q381885', 'Q200141'] },
  { icon: 'ruin', qids: ['Q839954', 'Q109607'] },
  { icon: 'castle', qids: ['Q16560', 'Q23413'] },
  { icon: 'building-2', qids: ['Q515', 'Q3957', 'Q486972'] },
  { icon: 'mountain', qids: ['Q23442', 'Q8502'] },
]

export const HERITAGE_DESIGNATION_QID = 'Q9259'

export function landmarkClassIcon(instanceOfQids: readonly (string | null | undefined)[] | null | undefined): CategoryIconName {
  const qids = new Set((instanceOfQids ?? []).filter((qid): qid is string => typeof qid === 'string'))
  for (const bucket of LANDMARK_QID_BUCKETS) {
    if (bucket.qids.some((qid) => qids.has(qid))) return bucket.icon
  }
  return 'landmark'
}

export function landmarkHasHeritageDesignation(instanceOfQids: readonly (string | null | undefined)[] | null | undefined): boolean {
  return (instanceOfQids ?? []).includes(HERITAGE_DESIGNATION_QID)
}

// ---- Corpus categories (open vocabulary) -------------------------------------------------

const CORPUS_CATEGORY_BUCKETS: readonly TokenBucket[] = [
  { icon: 'sun', tokens: ['deity', 'supernatural'] },
  { icon: 'house', tokens: ['house', 'dynasty'] },
  { icon: 'flag', tokens: ['tribe-or-nation', 'people-group', 'tribe', 'nation'] },
  { icon: 'sailboat', tokens: ['crew'] },
  { icon: 'crown', tokens: ['kingdom'] },
  { icon: 'badge', tokens: ['title'] },
  { icon: 'languages', tokens: ['language'] },
  { icon: 'clock', tokens: ['time'] },
]

export function corpusCategoryIcon(category: string | null | undefined): CategoryIconName {
  return resolveTokenBuckets(category, CORPUS_CATEGORY_BUCKETS, 'tag')
}

// Raw corpus-category tokens read as titles wherever a reader sees them ("suitor-group"
// → "Suitor group"); already-human labels ("Supernatural") pass through unchanged.
export function categoryChipLabel(token: string): string {
  const spaced = token.replace(/[-_]+/g, ' ').trim()
  if (spaced.length === 0) return token
  return spaced[0].toUpperCase() + spaced.slice(1)
}

// ---- Fixed vocabularies (closed sets; ICONS.md tables verbatim) --------------------------

export const NODE_KIND_ICONS: Readonly<Record<NodeKind, CategoryIconName>> = {
  person: 'user-round',
  place: 'map-pin',
  group: 'users-round',
  event: 'calendar-days',
  period: 'hourglass',
  work: 'book-open',
  passage: 'quote',
  object: 'amphora',
  concept: 'lightbulb',
}

export const RELATIONSHIP_FAMILY_ICONS: Readonly<Record<RelationshipFamily, CategoryIconName>> = {
  'containment-membership': 'circle-dot',
  'kinship-household': 'heart',
  'alliance-service': 'handshake',
  'claim-succession': 'crown',
  'location-participation': 'flag',
  'reference-derivation': 'quote',
}

// WorldLayerId plus the named non-data map affordances the atlas panel shows.
export type AtlasLayerIconKey =
  | 'territories' | 'landuse' | 'settlements' | 'activity' | 'landmarks' | 'biomes' | 'periodlanduse'
  | 'context-places' | 'journey' | 'todays-borders' | 'map-key' | 'background' | 'relief'
  | 'map-art' | 'map-art-sea' | 'map-art-land' | 'map-art-terrain' | 'map-art-decor'

export const ATLAS_LAYER_ICONS: Readonly<Record<AtlasLayerIconKey, CategoryIconName>> = {
  territories: 'castle',
  landuse: 'land-plot',
  settlements: 'building-2',
  activity: 'pickaxe',
  landmarks: 'landmark',
  biomes: 'trees',
  periodlanduse: 'wheat',
  'context-places': 'map-pinned',
  journey: 'route',
  'todays-borders': 'square-dashed',
  'map-key': 'map',
  background: 'satellite',
  relief: 'mountain',
  'map-art': 'pen-line',
  'map-art-sea': 'droplets',
  'map-art-land': 'leaf',
  'map-art-terrain': 'mountain',
  'map-art-decor': 'sailboat',
}

// The one time-behavior key union; the TimeBadge primitive derives its TimeBehavior
// type from this so the labels and the glyphs can never drift apart.
export type TimeBehaviorKey = 'follows-year' | 'nearest-snapshot' | 'all-times' | 'today-reference'

export const TIME_BEHAVIOR_ICONS: Readonly<Record<TimeBehaviorKey, CategoryIconName>> = {
  'follows-year': 'clock',
  'nearest-snapshot': 'camera',
  'all-times': 'infinity',
  'today-reference': 'map-pin',
}

export type ConfidenceIconKey = 'well-placed' | 'approximate' | 'debated' | 'story-location' | 'uncertain-range'

export const CONFIDENCE_ICONS: Readonly<Record<ConfidenceIconKey, CategoryIconName>> = {
  'well-placed': 'circle-check',
  approximate: 'circle-dashed',
  debated: 'circle-help',
  'story-location': 'feather',
  'uncertain-range': 'move-horizontal',
}

export type ProviderIconKey = 'wikipedia' | 'wikidata' | 'pleiades' | 'seshat'

export const PROVIDER_ICONS: Readonly<Record<ProviderIconKey, CategoryIconName>> = {
  wikipedia: 'globe',
  wikidata: 'database',
  pleiades: 'column',
  seshat: 'scroll',
}

// Provider ids are an open set (future reference sources); known ones resolve through
// the table and anything else wears the generic source icon deliberately.
export function providerIcon(providerId: string | null | undefined): CategoryIconName {
  if (typeof providerId !== 'string') return 'book-marked'
  return PROVIDER_ICONS[providerId.toLowerCase() as ProviderIconKey] ?? 'book-marked'
}

export type SeshatGroupIconKey = 'people and place' | 'language and belief' | 'how large it was' | 'how it was organized' | 'what was present'

export const SESHAT_GROUP_ICONS: Readonly<Record<SeshatGroupIconKey, CategoryIconName>> = {
  'people and place': 'scroll-text',
  'language and belief': 'languages',
  'how large it was': 'scaling',
  'how it was organized': 'network',
  'what was present': 'list-checks',
}

// Seshat variable labels matched as token buckets: real labels vary ("Religion Genus",
// "Professional Military Officer"), so the table keys on the doc's phrase stems.
const SESHAT_VARIABLE_BUCKETS: readonly TokenBucket[] = [
  { icon: 'star', tokens: ['capital'] },
  { icon: 'scroll-text', tokens: ['original name', 'alternative name'] },
  { icon: 'hourglass', tokens: ['duration'] },
  { icon: 'trending-up', tokens: ['peak year'] },
  { icon: 'languages', tokens: ['language', 'linguistic family'] },
  { icon: 'flame', tokens: ['religion', 'priesthood'] },
  { icon: 'users-round', tokens: ['polity population'] },
  { icon: 'scaling', tokens: ['polity territory'] },
  { icon: 'building-2', tokens: ['largest settlement', 'urban center'] },
  { icon: 'git-merge', tokens: ['centralization'] },
  { icon: 'layers', tokens: ['administrative level'] },
  { icon: 'network', tokens: ['settlement hierarchy'] },
  { icon: 'medal', tokens: ['military officer'] },
  { icon: 'shield', tokens: ['military level', 'professional soldier'] },
  { icon: 'scale', tokens: ['lawyer', 'court', 'judge', 'legal code'] },
  { icon: 'pen-line', tokens: ['written record', 'script'] },
  { icon: 'brain', tokens: ['philosophy'] },
  { icon: 'book-open', tokens: ['history'] },
  { icon: 'calendar-days', tokens: ['calendar'] },
  { icon: 'milestone', tokens: ['road'] },
  { icon: 'anchor', tokens: ['port'] },
  { icon: 'bridge', tokens: ['bridge'] },
  { icon: 'store', tokens: ['market'] },
  { icon: 'droplets', tokens: ['irrigation'] },
  { icon: 'anvil', tokens: ['iron', 'steel'] },
  { icon: 'horse', tokens: ['horse'] },
  { icon: 'sword', tokens: ['sword'] },
  { icon: 'helmet', tokens: ['helmet'] },
  { icon: 'arrow-right-left', tokens: ['succeeding', 'preceding'] },
]

export function seshatVariableIcon(variableLabel: string | null | undefined): CategoryIconName {
  return resolveTokenBuckets(variableLabel, SESHAT_VARIABLE_BUCKETS, 'scroll-text')
}

export type LandUseIconKey = 'foraging' | 'extensiveAgriculture' | 'intensiveAgriculture' | 'pastoralism' | 'urban'

export const LAND_USE_ICONS: Readonly<Record<LandUseIconKey, CategoryIconName>> = {
  foraging: 'apple',
  extensiveAgriculture: 'sprout',
  intensiveAgriculture: 'furrows',
  pastoralism: 'crook',
  urban: 'building-2',
}

export type LibraryIconKey =
  | 'corpora' | 'people-places' | 'maps' | 'live-services' | 'updates' | 'rights'
  | 'download-size' | 'unlocks-reading' | 'unlocks-comparison' | 'unlocks-search'

export const LIBRARY_ICONS: Readonly<Record<LibraryIconKey, CategoryIconName>> = {
  corpora: 'library',
  'people-places': 'contact-round',
  maps: 'map',
  'live-services': 'radio-tower',
  updates: 'refresh-cw',
  rights: 'badge-check',
  'download-size': 'hard-drive',
  'unlocks-reading': 'book-open',
  'unlocks-comparison': 'columns-2',
  'unlocks-search': 'search',
}

export type StudyListIconKey = 'manual' | 'generated' | 'live'

export const STUDY_LIST_ICONS: Readonly<Record<StudyListIconKey, CategoryIconName>> = {
  manual: 'bookmark',
  generated: 'search-check',
  live: 'rss',
}

// Every icon name any table can produce, for the parity test that proves no mapping
// points at a missing icon.
export function allMappedIconNames(): readonly CategoryIconName[] {
  const names = new Set<CategoryIconName>(['flask-conical', 'leaf', 'landmark', 'tag', 'book-marked'])
  const buckets = [MATERIAL_BUCKETS, TAXA_BUCKETS, CORPUS_CATEGORY_BUCKETS, SESHAT_VARIABLE_BUCKETS]
  for (const table of buckets) for (const bucket of table) names.add(bucket.icon)
  for (const bucket of LANDMARK_QID_BUCKETS) names.add(bucket.icon)
  const records = [NODE_KIND_ICONS, RELATIONSHIP_FAMILY_ICONS, ATLAS_LAYER_ICONS, TIME_BEHAVIOR_ICONS, CONFIDENCE_ICONS, PROVIDER_ICONS, SESHAT_GROUP_ICONS, LAND_USE_ICONS, LIBRARY_ICONS, STUDY_LIST_ICONS]
  for (const record of records) for (const name of Object.values(record)) names.add(name)
  return [...names].sort()
}
