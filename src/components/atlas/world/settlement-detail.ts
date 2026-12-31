import type {
  SettlementCapitalDetail,
  SettlementIdentityClaim,
  SettlementNameDetail,
  SettlementPopulationDetail,
  SettlementPopulationClaim,
  WorldFeatureDetail,
} from '../../../domain/world-atlas'
import { formatHistoricalYear, formatHistoricalYearSpan } from './year-format'

export interface SettlementDisplayNames {
  periodName: string | null
  modernName: string
}

export interface SettlementPopulationSummary {
  label: string
  globalRank: number | null
  basis: string | null
}

export function settlementDisplayNames(detail: WorldFeatureDetail): SettlementDisplayNames {
  const displayName = nonEmptyString(detail.displayName) ?? detail.name
  const modernName = nonEmptyString(detail.modernName) ?? detail.name
  const hasPeriodName = detail.nameStatus === 'period' || detail.periodNameAvailable === true
  return {
    periodName: hasPeriodName ? nonEmptyString(detail.periodName) ?? displayName : nonEmptyString(detail.periodName),
    modernName,
  }
}

export function settlementPopulationSummary(detail: WorldFeatureDetail): SettlementPopulationSummary | null {
  if (typeof detail.population === 'number' && Number.isFinite(detail.population)) {
    const value = Math.round(detail.population).toLocaleString('en-US')
    return {
      label: typeof detail.populationYear === 'number' ? `${value} in ${formatHistoricalYear(detail.populationYear)}` : value,
      globalRank: detail.globalRank ?? detail.rank ?? null,
      basis: detail.rankBasis ?? null,
    }
  }
  if (!detail.population || typeof detail.population !== 'object' || !Number.isFinite(detail.population.value)) return null
  const relationship = detail.population.relationship === 'nearest'
    ? 'Nearest published observation'
    : detail.population.relationship === 'exact'
      ? 'Published observation for this year'
      : null
  const source = detail.population.source?.label ?? detail.population.sourceId ?? null
  return {
    label: `${Math.round(detail.population.value).toLocaleString('en-US')} in ${formatHistoricalYear(detail.population.observationYear)}`,
    globalRank: detail.population.globalRank ?? null,
    basis: [relationship, source].filter(Boolean).join(' · ') || null,
  }
}

// The realms a city is the capital of in the year shown, each with the years it was, as
// search offers them ("Capital of Ottoman Empire, 1453 CE – 1922 CE").
export function settlementCapitalText(detail: WorldFeatureDetail): string {
  if (detail.capitals?.length) {
    return detail.capitals.map((capital) => {
      const territory = capital.territoryLabel ?? capital.name ?? capital.label ?? capital.territoryId ?? 'a recorded realm'
      const years = capitalYearsText(capital)
      return years ? `Capital of ${territory}, ${years}` : `Capital of ${territory}`
    }).join('; ')
  }
  if (!detail.isCapital && !detail.capital) return 'Not recorded as a capital in this year'
  const capitalOf = Array.isArray(detail.capitalOf)
    ? detail.capitalOf.filter((name): name is string => typeof name === 'string' && name !== '')
    : typeof detail.capitalOf === 'string' && detail.capitalOf !== ''
      ? [detail.capitalOf]
      : []
  return capitalOf.length > 0 ? `Capital of ${capitalOf.join(', ')}` : 'Capital in this year'
}

// "1453 CE – 1922 CE", "from 1814 CE": the years a capital statement gives; null when it gives none.
function capitalYearsText(capital: SettlementCapitalDetail): string | null {
  const start = typeof capital.startYear === 'number' ? capital.startYear : null
  const end = typeof capital.endYear === 'number' ? capital.endYear : null
  if (start === null && end === null) return null
  const span = formatHistoricalYearSpan(start, end)
  return span.charAt(0).toLocaleLowerCase() + span.slice(1)
}

export function settlementIdentityText(detail: WorldFeatureDetail): string[] {
  if (!detail.identities) return []
  if (Array.isArray(detail.identities)) {
    return detail.identities.flatMap((identity) => identityText(identity))
  }
  return Object.entries(detail.identities).flatMap(([system, raw]) => {
    if (Array.isArray(raw)) {
      return raw.flatMap((value) => primitiveText(value)).map((value) => `${system}: ${value}`)
    }
    const value = primitiveText(raw)
    if (value) return [`${system}: ${value}`]
    if (raw && typeof raw === 'object' && 'value' in raw) {
      return primitiveText(raw.value) ? [`${system}: ${String(raw.value)}`] : []
    }
    return []
  })
}

export function settlementSourceRecords(detail: WorldFeatureDetail): string[] {
  const claims = [
    ...(detail.identityClaims ?? []),
    ...(detail.names ?? []),
    ...(detail.populationClaims ?? []),
    ...(detail.capitalClaims ?? []),
    ...(detail.capitals ?? []),
  ]
  const sourceIds = new Set<string>()
  addSourceIds(sourceIds, detail)
  addSourceIds(sourceIds, detail.location)
  addSourceIds(sourceIds, detail.time)
  if (detail.population && typeof detail.population === 'object') {
    addSourceIds(sourceIds, detail.population)
    if (detail.population.source?.id) sourceIds.add(detail.population.source.id)
  }
  for (const claim of claims) addSourceIds(sourceIds, claim)

  const credits = detail.credits ?? (detail.credit ? [detail.credit] : [])
  const creditById = new Map(credits.map((credit) => [credit.id, credit]))
  const rows = [...sourceIds].sort().map((sourceId) => {
    const credit = creditById.get(sourceId)
    return credit ? `${credit.label} · ${sourceId}` : sourceId
  })
  for (const credit of credits) {
    if (!sourceIds.has(credit.id)) rows.push(credit.label)
  }

  for (const record of settlementClaimRecords(detail)) {
    if (!rows.includes(record)) rows.push(record)
  }
  return rows
}

export function settlementValidityText(detail: WorldFeatureDetail): string | null {
  if (typeof detail.validity === 'string' && detail.validity !== '') return detail.validity
  if (detail.validity && typeof detail.validity === 'object') {
    if (detail.validity.label) return detail.validity.label
    return formatHistoricalYearSpan(detail.validity.startYear, detail.validity.endYear)
  }
  if (detail.time) return detail.time.label || formatHistoricalYearSpan(detail.time.startYear, detail.time.endYear)
  return null
}

type SettlementSourceCarrier = {
  sourceId?: string | null
  sourceIds?: readonly string[]
}

function addSourceIds(target: Set<string>, value: SettlementSourceCarrier | null | undefined) {
  if (!value) return
  const sourceId = nonEmptyString(value.sourceId)
  if (sourceId) target.add(sourceId)
  for (const id of value.sourceIds ?? []) {
    const source = nonEmptyString(id)
    if (source) target.add(source)
  }
}

function settlementClaimRecords(detail: WorldFeatureDetail): string[] {
  const claims: readonly (SettlementNameDetail | SettlementPopulationClaim | SettlementPopulationDetail)[] = [
    ...(detail.names ?? []),
    ...(detail.populationClaims ?? []),
    ...(detail.population && typeof detail.population === 'object' ? [detail.population] : []),
  ]
  return claims.flatMap((claim) => {
    const sourceRecord = 'sourceRecord' in claim ? nonEmptyString(claim.sourceRecord) : null
    if (!sourceRecord) return []
    const sourceId = 'sourceId' in claim ? nonEmptyString(claim.sourceId) : null
    return [sourceId ? `${sourceId}: ${sourceRecord}` : sourceRecord]
  })
}

function identityText(identity: Readonly<Record<string, unknown>> | SettlementIdentityClaim): string[] {
  const system = nonEmptyString(identity.system)
  const value = primitiveText(identity.value)
  return system && value ? [`${system}: ${value}`] : []
}

function primitiveText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' || typeof value === 'number'
    ? String(value)
    : null
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}
