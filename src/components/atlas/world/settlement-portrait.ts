// What a city card says about its illustration from the city and settlement art pack: the
// caption under the drawing and the lines in Sources & details. The pack names building
// traditions and eras by key; these are their reader-facing names.
//
// Kept dependency-free so tests can import it under Node's type stripping.

import type { SettlementPortrait } from '../../../resources/world-settlement-art'
import { formatHistoricalYear } from './year-format'

// Each tradition as it reads before "style": "the Greco-Roman style".
const FAMILY_LABELS: Readonly<Record<string, string>> = {
  'mesopotamian': 'Mesopotamian',
  'egyptian': 'Egyptian',
  'levantine': 'Levantine',
  'greco-roman': 'Greco-Roman',
  'persian-central-asian': 'Persian and Central Asian',
  'south-asian': 'South Asian',
  'east-asian': 'East Asian',
  'southeast-asian': 'Southeast Asian',
  'steppe': 'steppe',
  'norse': 'Norse',
  'high-medieval-european': 'medieval European',
  'islamic-medina': 'Islamic',
  'sahel': 'Sahelian',
  'east-southern-african': 'East and Southern African',
  'mesoamerican': 'Mesoamerican',
  'andean': 'Andean',
  'oceanian': 'Oceanian',
  'early-modern-european': 'early modern European',
  'industrial': 'industrial',
  'modern': 'modern',
}

// Each era as it reads after "of the": "of the imperial age", "of the Late Horizon".
const ERA_LABELS: Readonly<Record<string, string>> = {
  'mesopotamian.early-bronze': 'Early Bronze Age',
  'mesopotamian.late-bronze': 'Late Bronze Age',
  'mesopotamian.neo-imperial': 'age of the late empires',
  'egyptian.old-kingdom': 'Old Kingdom',
  'egyptian.new-kingdom': 'New Kingdom',
  'egyptian.late-antique': 'late antique age',
  'levantine.bronze-age': 'Bronze Age',
  'levantine.iron-age': 'Iron Age',
  'levantine.late-antique': 'late antique age',
  'greco-roman.archaic': 'Archaic period',
  'greco-roman.classical': 'Classical period',
  'greco-roman.imperial': 'imperial age',
  'persian-central-asian.achaemenid': 'Achaemenid age',
  'persian-central-asian.sasanian': 'Sasanian age',
  'persian-central-asian.timurid': 'Timurid age',
  'south-asian.mauryan': 'Mauryan age',
  'south-asian.gupta': 'Gupta age',
  'south-asian.mughal': 'Mughal age',
  'east-asian.han': 'Han age',
  'east-asian.tang': 'Tang age',
  'east-asian.ming': 'Ming age',
  'southeast-asian.early-kingdom': 'early kingdoms',
  'southeast-asian.temple-city': 'age of the temple cities',
  'southeast-asian.maritime-early-modern': 'age of the trading ports',
  'steppe.bronze-iron': 'Bronze and Iron Ages',
  'steppe.turkic': 'Turkic age',
  'steppe.mongol': 'Mongol age',
  'norse.migration': 'Migration Period',
  'norse.viking': 'Viking Age',
  'norse.christian-medieval': 'Christian Middle Ages',
  'high-medieval-european.romanesque': 'Romanesque age',
  'high-medieval-european.gothic': 'Gothic age',
  'high-medieval-european.late-medieval': 'late Middle Ages',
  'islamic-medina.early-caliphate': 'early caliphates',
  'islamic-medina.medieval': 'Middle Ages',
  'islamic-medina.ottoman': 'Ottoman age',
  'sahel.early-urban': 'first towns',
  'sahel.medieval-imperial': 'age of the great empires',
  'sahel.early-modern': 'early modern age',
  'east-southern-african.iron-age': 'Iron Age',
  'east-southern-african.swahili': 'Swahili coast towns',
  'east-southern-african.stone-polity': 'age of the stone-walled towns',
  'mesoamerican.preclassic': 'Preclassic period',
  'mesoamerican.classic': 'Classic period',
  'mesoamerican.postclassic': 'Postclassic period',
  'andean.early-horizon': 'Early Horizon',
  'andean.middle-horizon': 'Middle Horizon',
  'andean.late-horizon': 'Late Horizon',
  'oceanian.ancestral-village': 'ancestral villages',
  'oceanian.monumental-island': 'age of the monument builders',
  'oceanian.early-contact': 'years of first contact',
  'early-modern-european.renaissance': 'Renaissance',
  'early-modern-european.baroque': 'Baroque age',
  'early-modern-european.enlightenment': 'Enlightenment',
  'industrial.early-industrial': 'early industrial age',
  'industrial.railway-age': 'railway age',
  'industrial.metropolitan': 'age of the great cities',
  'modern.interwar': 'interwar years',
  'modern.postwar': 'postwar years',
  'modern.contemporary': 'present day',
}

export function settlementArtFamilyLabel(family: string): string {
  return FAMILY_LABELS[family] ?? family.replaceAll('-', ' ')
}

export function settlementArtEraLabel(family: string, era: string): string {
  return ERA_LABELS[`${family}.${era}`] ?? era.replaceAll('-', ' ')
}

// "the Greco-Roman style of the imperial age"
export function settlementArtStyleLabel(portrait: Pick<SettlementPortrait, 'family' | 'era'>): string {
  return `the ${settlementArtFamilyLabel(portrait.family)} style of the ${settlementArtEraLabel(portrait.family, portrait.era)}`
}

// Under the drawing: what it shows, in a few words.
export function settlementPortraitCaption(portrait: SettlementPortrait): string {
  return `Illustration of a ${portrait.sizeClass} in ${settlementArtStyleLabel(portrait)}`
}

// The rows of "The illustration" in Sources & details: the style and why, and the size and why.
export function settlementPortraitDetails(portrait: SettlementPortrait, placeName: string, year: number): readonly { label: string; value: string }[] {
  const style = `${capitalized(settlementArtFamilyLabel(portrait.family))}, ${settlementArtEraLabel(portrait.family, portrait.era)}`
  const realm = realmName(portrait.realm?.name ?? null)
  const why = portrait.basis === 'region'
    ? `The art pack does not review ${placeName}; the drawing shows the building tradition of its region in ${formatHistoricalYear(year)}, as the pack dates that tradition.`
    : portrait.basis === 'realm'
    ? `The art pack’s review gives ${placeName} this style in another year, and it holds through the years of ${realm}, which ${placeName} lies within in ${formatHistoricalYear(year)}.`
    : `The art pack’s review gives ${placeName} this style in ${formatHistoricalYear(year)}.`
  const size = portrait.sizeBasis === 'population' && portrait.population !== null
    ? `${capitalized(portrait.sizeClass)}, from about ${Math.round(portrait.population).toLocaleString('en-US')} people${portrait.populationYear !== null ? ` in ${formatHistoricalYear(portrait.populationYear)}` : ''}`
    : portrait.sizeBasis === 'unrecorded'
    ? `${capitalized(portrait.sizeClass)}, since no size is recorded for ${placeName} in this year`
    : `${capitalized(portrait.sizeClass)}, as the art pack’s review sets it for ${placeName} in this year`
  return [
    { label: 'Style', value: style },
    { label: 'Why this style', value: why },
    { label: 'Size drawn', value: size },
  ]
}

// The review's own note on how sure it is, for a style given to the place itself. A realm's
// row carries only the place's own reviewed style, which "Why this style" explains.
export function settlementPortraitNote(portrait: SettlementPortrait): string | null {
  return portrait.basis === 'place' ? portrait.note : null
}

// "the Roman Empire": a realm named by a common noun reads with "the".
function realmName(name: string | null): string {
  if (!name) return 'a realm'
  if (/^the\s/i.test(name)) return name
  return /\b(?:Empire|Kingdom|Caliphate|Sultanate|Khanate|Khaganate|Republic|Confederation|Confederacy|Union|Dynasty)\b/.test(name) ? `the ${name}` : name
}

function capitalized(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1)
}
