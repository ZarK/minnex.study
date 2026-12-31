// The installed city and settlement art pack (server/atlas/world/world-settlement-art-service.mjs):
// the illustration a city's card shows for the year, and the engraved map's decorations. Every
// reader is strict, so a malformed answer reads as "no art" instead of breaking the card or map.

import { apiUrl } from './api-url.ts'

export const SETTLEMENT_ART_SIZE_CLASSES = ['farmstead', 'hamlet', 'village', 'town', 'city', 'metropolis'] as const
export type SettlementArtSizeClass = (typeof SETTLEMENT_ART_SIZE_CLASSES)[number]

export interface SettlementArtSource {
  id: string
  name: string
  rights: string
  attribution: string | null
  url: string | null
  licenseUrl: string | null
}

export interface SettlementArtImage {
  url: string
  width: number
  height: number
}

export interface SettlementPortrait {
  assetKey: string
  family: string
  era: string
  sizeClass: SettlementArtSizeClass
  // The size was read from the place's recorded population, or set by the pack's reviewed row.
  sizeBasis: 'population' | 'size-override' | 'unrecorded'
  population: number | null
  populationYear: number | null
  // The style is reviewed for the place itself, or for a realm it lies within in the year.
  // or, for a place the pack does not review, the tradition of its region in that year.
  basis: 'place' | 'realm' | 'region'
  realm: { name: string | null; wikidataId: string | null } | null
  note: string | null
  sources: readonly SettlementArtSource[]
  images: { inspector: SettlementArtImage; region: SettlementArtImage | null }
}

export interface SettlementPortraitAnswer {
  available: boolean
  portrait: SettlementPortrait | null
}

export interface MapDecorationRule {
  id: string
  flourishKind: 'period-ship' | 'compass-rose'
  assetKey: string
  startYear: number
  endYear: number
  longitudeRanges: readonly (readonly [number, number])[]
  latitudeRange: readonly [number, number]
  priority: number
  scale: number
}

export interface SettlementArtMeta {
  available: boolean
  buildFingerprint: string | null
  decorations: readonly MapDecorationRule[]
  decorationCredit: SettlementArtSource | null
}

export const UNAVAILABLE_SETTLEMENT_ART: SettlementArtMeta = { available: false, buildFingerprint: null, decorations: [], decorationCredit: null }

export const SETTLEMENT_ART_META_URL = '/api/atlas/world/settlement-art/meta'

export function settlementPortraitUrl(featureId: string, year: number): string {
  return apiUrl(`/api/atlas/world/settlement-art/portrait?${new URLSearchParams({ feature: featureId, year: String(year) }).toString()}`)
}

export function settlementArtImageUrl(buildFingerprint: string, register: 'inspector' | 'region' | 'map', assetKey: string): string {
  return apiUrl(`/api/atlas/world/settlement-art/images/${buildFingerprint}/${register}/${assetKey}`)
}

const ART_IMAGE_PATH = /^\/api\/atlas\/world\/settlement-art\/images\/[0-9a-f]{64}\/(?:inspector|region|map)\/[a-z0-9]+(?:[.-][a-z0-9]+)*$/
const FINGERPRINT = /^[0-9a-f]{64}$/

export function readSettlementPortraitAnswer(value: unknown): SettlementPortraitAnswer | null {
  const record = asRecord(value)
  if (!record || typeof record.available !== 'boolean') return null
  if (record.portrait === null || record.portrait === undefined) return { available: record.available, portrait: null }
  const portrait = readPortrait(record.portrait)
  return portrait ? { available: record.available, portrait } : null
}

function readPortrait(value: unknown): SettlementPortrait | null {
  const record = asRecord(value)
  if (!record) return null
  const images = asRecord(record.images)
  const inspector = readImage(images?.inspector)
  const sizeClass = record.sizeClass
  if (!inspector || !text(record.assetKey) || !text(record.family) || !text(record.era)
    || typeof sizeClass !== 'string' || !SETTLEMENT_ART_SIZE_CLASSES.includes(sizeClass as SettlementArtSizeClass)
    || (record.sizeBasis !== 'population' && record.sizeBasis !== 'size-override' && record.sizeBasis !== 'unrecorded')
    || (record.basis !== 'place' && record.basis !== 'realm' && record.basis !== 'region')) return null
  const realm = asRecord(record.realm)
  return {
    assetKey: record.assetKey as string,
    family: record.family as string,
    era: record.era as string,
    sizeClass: sizeClass as SettlementArtSizeClass,
    sizeBasis: record.sizeBasis,
    population: finiteOrNull(record.population),
    populationYear: Number.isInteger(record.populationYear) ? record.populationYear as number : null,
    basis: record.basis,
    realm: realm ? { name: text(realm.name) ? realm.name as string : null, wikidataId: text(realm.wikidataId) ? realm.wikidataId as string : null } : null,
    note: text(record.note) ? record.note as string : null,
    sources: Array.isArray(record.sources) ? record.sources.map(readSource).filter((source): source is SettlementArtSource => source !== null) : [],
    images: { inspector, region: readImage(images?.region) },
  }
}

export function readSettlementArtMeta(value: unknown): SettlementArtMeta | null {
  const record = asRecord(value)
  if (!record || typeof record.available !== 'boolean') return null
  if (!record.available) return UNAVAILABLE_SETTLEMENT_ART
  if (typeof record.buildFingerprint !== 'string' || !FINGERPRINT.test(record.buildFingerprint)) return null
  return {
    available: true,
    buildFingerprint: record.buildFingerprint,
    decorations: Array.isArray(record.decorations) ? record.decorations.map(readDecorationRule).filter((rule): rule is MapDecorationRule => rule !== null) : [],
    decorationCredit: readSource(record.decorationCredit),
  }
}

function readDecorationRule(value: unknown): MapDecorationRule | null {
  const rule = asRecord(value)
  if (!rule) return null
  const kind = rule.flourishKind
  const latitude = rule.latitudeRange
  const longitudes = rule.longitudeRanges
  if ((kind !== 'period-ship' && kind !== 'compass-rose') || !text(rule.id) || typeof rule.assetKey !== 'string'
    || !/^decor\.[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(rule.assetKey)
    || !Number.isSafeInteger(rule.startYear) || !Number.isSafeInteger(rule.endYear) || (rule.startYear as number) > (rule.endYear as number)
    || !Number.isSafeInteger(rule.priority) || typeof rule.scale !== 'number' || !Number.isFinite(rule.scale)
    || !isRange(latitude, -90, 90) || !Array.isArray(longitudes) || longitudes.length === 0
    || !longitudes.every((range) => isRange(range, -180, 180))) return null
  return {
    id: rule.id as string,
    flourishKind: kind,
    assetKey: rule.assetKey,
    startYear: rule.startYear as number,
    endYear: rule.endYear as number,
    longitudeRanges: (longitudes as number[][]).map((range) => [range[0], range[1]] as const),
    latitudeRange: [(latitude as number[])[0], (latitude as number[])[1]],
    priority: rule.priority as number,
    scale: Math.min(2, Math.max(0.5, rule.scale)),
  }
}

function readSource(value: unknown): SettlementArtSource | null {
  const record = asRecord(value)
  if (!record || !text(record.id) || !text(record.name) || !text(record.rights)) return null
  return {
    id: record.id as string,
    name: record.name as string,
    rights: record.rights as string,
    attribution: text(record.attribution) ? record.attribution as string : null,
    url: webAddress(record.url),
    licenseUrl: webAddress(record.licenseUrl),
  }
}

function readImage(value: unknown): SettlementArtImage | null {
  const record = asRecord(value)
  if (!record || typeof record.url !== 'string' || !ART_IMAGE_PATH.test(record.url)
    || !Number.isInteger(record.width) || !Number.isInteger(record.height)
    || (record.width as number) < 1 || (record.height as number) < 1) return null
  return { url: apiUrl(record.url), width: record.width as number, height: record.height as number }
}

function isRange(value: unknown, minimum: number, maximum: number): boolean {
  return Array.isArray(value) && value.length === 2 && value.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
    && value[0] >= minimum && value[1] <= maximum && value[0] <= value[1]
}

function webAddress(value: unknown): string | null {
  return typeof value === 'string' && /^https:\/\//.test(value) ? value : null
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function text(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== ''
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}
