// The engraved drawings a map object's card shows when no settlement drawing applies: a
// landscape's typical vegetation; for a group of dated finds, a drawing of each kind of material
// they were dated from, and of the kind of site each was found at when its name says. All are the
// project's own engraved card illustrations in assets/map-art/cards/; every import is explicit
// so unreviewed art cannot enter the bundle.

import digSite from '../../../../../assets/map-art/cards/finds-archaeological-site.webp?url'
import { landscapeDrawing } from './landscape-art'
import materialBone from '../../../../../assets/map-art/cards/material-bone.webp?url'
import materialCeramic from '../../../../../assets/map-art/cards/material-ceramic.webp?url'
import materialCharcoal from '../../../../../assets/map-art/cards/material-charcoal.webp?url'
import materialFibre from '../../../../../assets/map-art/cards/material-fibre-textile.webp?url'
import materialGrain from '../../../../../assets/map-art/cards/material-grain-seed.webp?url'
import materialMetal from '../../../../../assets/map-art/cards/material-metal.webp?url'
import materialSediment from '../../../../../assets/map-art/cards/material-sediment.webp?url'
import materialShell from '../../../../../assets/map-art/cards/material-shell.webp?url'
import materialTooth from '../../../../../assets/map-art/cards/material-tooth-antler.webp?url'
import materialWood from '../../../../../assets/map-art/cards/material-wood.webp?url'
import siteTell from '../../../../../assets/map-art/cards/site-tell.webp?url'
import siteMidden from '../../../../../assets/map-art/cards/site-midden.webp?url'
import siteRuin from '../../../../../assets/map-art/cards/site-ruin.webp?url'
import siteTumulus from '../../../../../assets/map-art/cards/site-tumulus.webp?url'
import siteCairn from '../../../../../assets/map-art/cards/site-cairn.webp?url'
import siteNecropolis from '../../../../../assets/map-art/cards/site-necropolis.webp?url'
import siteDolmen from '../../../../../assets/map-art/cards/site-dolmen.webp?url'
import siteHillfort from '../../../../../assets/map-art/cards/site-hillfort.webp?url'

export interface CardArt {
  url: string
  width: number
  height: number
  caption: string
}

// Names in ecoregion words that are written with a capital.
const PROPER_WORDS = new Set(['amazonian', 'amazon', 'orinoco', 'congolian', 'new', 'guinea', 'asian', 'indochina', 'angolan', 'australia', 'siberian', 'andean', 'tibetan', 'iberian', 'mojave', 'namib', 'namibian', 'sonoran', 'thar', 'socotra', 'sundarbans', 'taimyr'])

// Drawings whose folder name does not read as words on its own.
const ECOREGION_CAPTIONS: Readonly<Record<string, string>> = {
  'baobab-bearing': 'dry forest with baobabs',
  'oak-beech': 'oak and beech forest',
  'olive-oak-maquis': 'olive and oak maquis',
  'pine-oak-highland': 'pine and oak highland forest',
  'forest-tundra-transition': 'forest giving way to tundra',
  'sand-sea': 'a sand sea',
  'salt-pan': 'a salt pan',
  'oasis': 'an oasis',
  'rocky-hamada': 'a rocky desert plateau',
  'ice-cap-margin': 'the edge of an ice cap',
  'socotra-xeric-shrubland': 'Socotra dry shrubland',
  'southeastern-indochina-dry-evergreen': 'dry evergreen forest of southeastern Indochina',
  'angolan-miombo-woodland': 'Angolan miombo woodland',
  'central-andean-wet-puna': 'wet puna of the central Andes',
  'northern-andean-paramo': 'páramo of the northern Andes',
  'central-tibetan-alpine-steppe': 'alpine steppe of central Tibet',
  'southeastern-iberian-woodland': 'woodland of southeastern Iberia',
  'southeast-australia-temperate-forest': 'temperate forest of southeastern Australia',
}

function ecoregionWords(ecoregion: string): string {
  if (ECOREGION_CAPTIONS[ecoregion]) return ECOREGION_CAPTIONS[ecoregion]
  return ecoregion.split('-').map((word) => PROPER_WORDS.has(word) ? word[0].toUpperCase() + word.slice(1) : word).join(' ')
}

// The drawing a landscape card opens with: the biome's drawing that fits the ecoregion's name
// or biogeographic realm (landscape-art.ts), never one from another part of the world.
export function landscapeArt(biomeId: string | null | undefined, name = '', realm: string | null = null): CardArt | null {
  const drawing = landscapeDrawing(biomeId, name, realm)
  return drawing ? { url: drawing.url, width: drawing.width, height: drawing.height, caption: `Illustration of ${ecoregionWords(drawing.ecoregion)}` } : null
}

export const DIG_SITE_ART: CardArt = { url: digSite, width: 1024, height: 1024, caption: 'Illustration of an archaeological site' }

// The M1 materials, each with the words a source may use for it (lower case, matched at the
// start of a word of the recorded material: "charcoal; charbon de bois", "Bone collagen",
// "seeds", but not "ash" inside "wash").
const MATERIALS: readonly { id: string; label: string; url: string; words: readonly string[] }[] = [
  { id: 'charcoal', label: 'Charcoal and ash', url: materialCharcoal, words: ['charcoal', 'charbon', 'charred', 'ash', 'burnt', 'burned'] },
  { id: 'wood', label: 'Wood', url: materialWood, words: ['wood', 'timber', 'bark', 'twig'] },
  { id: 'bone', label: 'Bone', url: materialBone, words: ['bone', 'collagen', 'skeleton'] },
  { id: 'tooth-antler', label: 'Tooth and antler', url: materialTooth, words: ['tooth', 'teeth', 'antler', 'ivory', 'enamel', 'dentine', 'horn'] },
  { id: 'shell', label: 'Shell', url: materialShell, words: ['shell', 'mollus', 'snail'] },
  { id: 'grain-seed', label: 'Grain and seeds', url: materialGrain, words: ['grain', 'seed', 'cereal', 'nut', 'fruit', 'pit', 'kernel', 'cob', 'maize', 'wheat', 'barley', 'rice'] },
  { id: 'fibre-textile', label: 'Fibre and textile', url: materialFibre, words: ['textile', 'fibre', 'fiber', 'cloth', 'cord', 'rope', 'basket', 'leather', 'hair'] },
  { id: 'ceramic', label: 'Pottery', url: materialCeramic, words: ['ceramic', 'pottery', 'sherd', 'potsherd', 'residue', 'vessel'] },
  { id: 'sediment', label: 'Soil and sediment', url: materialSediment, words: ['sediment', 'soil', 'peat', 'organic', 'humic', 'gyttja', 'dung', 'midden'] },
  { id: 'metal', label: 'Metal', url: materialMetal, words: ['metal', 'copper', 'bronze', 'iron', 'slag'] },
]

export interface MaterialChip {
  id: string
  label: string
  url: string
  // The source's own words this chip stands for, for the tooltip and screen readers.
  recorded: readonly string[]
  // How many of the listed samples were dated from it, when the samples are listed.
  samples: number
}

function drawnMaterial(raw: string) {
  const words = raw.toLowerCase().split(/[^a-z]+/).filter(Boolean)
  return MATERIALS.find((candidate) => candidate.words.some((word) => words.some((recorded) => recorded.startsWith(word))))
}

// The recorded materials gathered under the M1 drawings, in the order they were first named,
// with how many of the listed samples each covers; a material no drawing covers keeps its own
// words without a drawing.
export function materialChips(materials: readonly string[], sampleMaterials: readonly (string | null | undefined)[] = []): { chips: readonly MaterialChip[]; other: readonly string[] } {
  const counts = new Map<string, number>()
  for (const raw of sampleMaterials) {
    const material = raw ? drawnMaterial(raw) : undefined
    if (material) counts.set(material.id, (counts.get(material.id) ?? 0) + 1)
  }
  const chips = new Map<string, MaterialChip>()
  const other: string[] = []
  for (const raw of materials) {
    const material = drawnMaterial(raw)
    if (!material) {
      if (!other.includes(raw)) other.push(raw)
      continue
    }
    const chip = chips.get(material.id) ?? { id: material.id, label: material.label, url: material.url, recorded: [], samples: counts.get(material.id) ?? 0 }
    chips.set(material.id, chip.recorded.includes(raw) ? chip : { ...chip, recorded: [...chip.recorded, raw] })
  }
  return { chips: [...chips.values()], other }
}

// The drawing for one recorded material, or null when no drawing covers it.
export function materialArtUrl(raw: string | null | undefined): string | null {
  return raw ? drawnMaterial(raw)?.url ?? null : null
}

// What kind of place a dig site was, when its name says so ("Tell Sabi Abyad", "Grotte du
// Renne", "Skara Brae midden"): the radiocarbon records name sites but give no site type, so
// only the name can say it, and a site whose name says nothing has no kind. Caves, rock
// shelters and settlements are named without a drawing, since the art has none that fits them.
export interface SiteKind {
  id: string
  label: string
  art: CardArt | null
}

const SITE_KINDS: readonly { id: string; label: string; pattern: RegExp; art: CardArt | null }[] = [
  { id: 'tell', label: 'Tell or mound site', pattern: /\b(?:tell|tel|tepe|t[eé]p[eé]|h[oö]y[uü]k|tappeh|tall)\b/i, art: { url: siteTell, width: 768, height: 768, caption: 'Illustration of a tell' } },
  { id: 'midden', label: 'Midden, a heap of refuse', pattern: /\b(?:midden|shell ?mound|sambaqui|conchero|kjøkkenmødding)\b/i, art: { url: siteMidden, width: 768, height: 768, caption: 'Illustration of a midden' } },
  { id: 'dolmen', label: 'Dolmen or megalithic tomb', pattern: /\b(?:dolmen|megalith\w*|passage grave|dysse|gånggrift|portal tomb)\b/i, art: { url: siteDolmen, width: 768, height: 640, caption: 'Illustration of a dolmen' } },
  { id: 'cairn', label: 'Cairn', pattern: /\b(?:cairn|röse|rös)\b/i, art: { url: siteCairn, width: 768, height: 768, caption: 'Illustration of a cairn' } },
  { id: 'tumulus', label: 'Burial mound', pattern: /\b(?:tumulus|tumuli|barrow|kurgan|mound|hügel|gravhög|kofun)\b/i, art: { url: siteTumulus, width: 768, height: 615, caption: 'Illustration of a burial mound' } },
  { id: 'necropolis', label: 'Cemetery', pattern: /\b(?:cemetery|necropolis|grave(?:yard|field)?|burial|gräberfeld|tomb)\b/i, art: { url: siteNecropolis, width: 768, height: 768, caption: 'Illustration of a necropolis' } },
  { id: 'hillfort', label: 'Hillfort', pattern: /\b(?:hillfort|hill ?fort|castro|oppidum|fornborg|burgwall)\b/i, art: { url: siteHillfort, width: 768, height: 615, caption: 'Illustration of a hillfort' } },
  { id: 'ruin', label: 'Ruins', pattern: /\b(?:ruins?)\b/i, art: { url: siteRuin, width: 768, height: 768, caption: 'Illustration of ruins' } },
  { id: 'cave', label: 'Cave', pattern: /\b(?:cave|grotte|grotta|cueva|h[oö]hle|caverna|jaskinia)\b/i, art: null },
  { id: 'shelter', label: 'Rock shelter', pattern: /\b(?:shelter|rockshelter|abri|abrigo|riparo)\b/i, art: null },
  { id: 'settlement', label: 'Settlement', pattern: /\b(?:settlement|village|siedlung|boplats|pueblo)\b/i, art: null },
]

export function siteKind(name: string): SiteKind | null {
  const kind = SITE_KINDS.find((candidate) => candidate.pattern.test(name))
  return kind ? { id: kind.id, label: kind.label, art: kind.art } : null
}
