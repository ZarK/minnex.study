// Declarative multi-era calendar engine for client screens consuming `minnex.study-world/1`
// calendar manifests. Mirrors `server/atlas/world/world-calendar.mjs` with zero external
// dependencies so Earth and custom-world dates format and parse identically across server and UI.

export type WorldCalendarDirection = 'down' | 'up'
export type WorldEraPlacement = 'prefix' | 'suffix'

export interface WorldCalendarEraInput {
  id?: string
  label?: string
  name?: string
  shortLabel?: string
  short?: string
  aliases?: readonly string[]
  direction: WorldCalendarDirection
  startTick: number | null
  endTick: number | null
  displayOrigin?: number
  epochTick?: number
  placement?: WorldEraPlacement
  labelPosition?: WorldEraPlacement
}

export interface WorldCalendarEra {
  readonly id: string
  readonly label: string
  readonly name: string
  readonly shortLabel: string
  readonly short: string
  readonly aliases: readonly string[]
  readonly direction: WorldCalendarDirection
  readonly startTick: number | null
  readonly endTick: number | null
  readonly displayOrigin: number
  readonly epochTick: number
  readonly placement: WorldEraPlacement
  readonly tokens: readonly string[]
}

export interface WorldCalendarMilestone {
  readonly tick: number
  readonly label: string
  readonly description?: string
  readonly surfaceId?: string
}

export interface WorldCalendarConfig {
  id?: string
  label?: string
  name?: string
  unitLabel?: string
  epochTick?: number
  minTick?: number | null
  maxTick?: number | null
  defaultTick?: number
  eras: readonly WorldCalendarEraInput[]
  scrubberMilestones?: readonly WorldCalendarMilestone[]
}

export interface WorldCalendarBoundsOptions {
  minTick?: number | null
  maxTick?: number | null
}

export type WorldCalendarParseEntry =
  | { kind: 'ok'; tick: number }
  | { kind: 'invalid' }
  | { kind: 'out-of-range' }

function formatMagnitude(magnitude: number): string {
  return magnitude >= 10_000 ? magnitude.toLocaleString('en-US') : String(magnitude)
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function normalizeNullableTick(value: unknown): number | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new Error(`WORLD_CALENDAR_TICK_INVALID:${String(value)}`)
  }
  return value
}

function normalizeEra(raw: WorldCalendarEraInput, index: number, epochTick: number, upEraCount: number): WorldCalendarEra {
  const id = isNonEmptyString(raw.id) ? raw.id.trim() : `era-${index + 1}`
  const shortLabel = isNonEmptyString(raw.shortLabel)
    ? raw.shortLabel.trim()
    : (isNonEmptyString(raw.short) ? raw.short.trim() : id.toUpperCase())
  const label = isNonEmptyString(raw.label)
    ? raw.label.trim()
    : (isNonEmptyString(raw.name) ? raw.name.trim() : shortLabel)
  const direction: WorldCalendarDirection = raw.direction === 'down' ? 'down' : 'up'
  const startTick = normalizeNullableTick(raw.startTick)
  const endTick = normalizeNullableTick(raw.endTick)
  if (startTick !== null && endTick !== null && startTick > endTick) {
    throw new Error(`WORLD_CALENDAR_ERA_RANGE_INVALID:${id}`)
  }
  const displayOrigin = typeof raw.displayOrigin === 'number' && Number.isSafeInteger(raw.displayOrigin) && raw.displayOrigin >= 0
    ? raw.displayOrigin
    : 1
  const anchorTick = typeof raw.epochTick === 'number' && Number.isSafeInteger(raw.epochTick)
    ? raw.epochTick
    : (direction === 'down' ? (endTick ?? epochTick) : (startTick ?? epochTick))

  const explicitPlacement = raw.placement === 'prefix' || raw.placement === 'suffix'
    ? raw.placement
    : (raw.labelPosition === 'prefix' || raw.labelPosition === 'suffix' ? raw.labelPosition : null)
  const placement: WorldEraPlacement = explicitPlacement ?? (direction === 'down' ? 'suffix' : (upEraCount >= 2 ? 'prefix' : 'suffix'))

  const aliases = Array.isArray(raw.aliases)
    ? raw.aliases.filter(isNonEmptyString).map((value) => value.trim())
    : []

  const tokenSet = new Set(
    [shortLabel, label, id, ...aliases]
      .map((token) => token.replace(/\s+/gu, ' ').trim())
      .filter(Boolean),
  )

  return Object.freeze({
    id,
    label,
    name: label,
    shortLabel,
    short: shortLabel,
    direction,
    startTick,
    endTick,
    displayOrigin,
    epochTick: anchorTick,
    placement,
    aliases: Object.freeze(aliases),
    tokens: Object.freeze([...tokenSet]),
  })
}

function normalizeMilestones(rawList: readonly WorldCalendarMilestone[] | undefined): readonly WorldCalendarMilestone[] {
  if (!Array.isArray(rawList)) return Object.freeze([])
  const list: WorldCalendarMilestone[] = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    if (!Number.isSafeInteger(item.tick) || !isNonEmptyString(item.label)) continue
    list.push(Object.freeze({
      tick: item.tick,
      label: item.label.trim(),
      ...(isNonEmptyString(item.description) ? { description: item.description.trim() } : {}),
      ...(isNonEmptyString(item.surfaceId) ? { surfaceId: item.surfaceId.trim() } : {}),
    }))
  }
  return Object.freeze(list)
}

function eraContainsTick(era: WorldCalendarEra, tick: number): boolean {
  if (era.startTick !== null && tick < era.startTick) return false
  if (era.endTick !== null && tick > era.endTick) return false
  return true
}

function formatEraDisplay(era: WorldCalendarEra, tick: number): string {
  const magnitude = era.direction === 'down'
    ? (era.epochTick - tick) + era.displayOrigin
    : (tick - era.epochTick) + era.displayOrigin
  const formattedNumber = formatMagnitude(magnitude)
  return era.placement === 'prefix'
    ? `${era.shortLabel} ${formattedNumber}`
    : `${formattedNumber} ${era.shortLabel}`
}

function tickFromEraNumber(era: WorldCalendarEra, displayNumber: number): number | null {
  if (!Number.isSafeInteger(displayNumber) || displayNumber < era.displayOrigin) return null
  const offset = displayNumber - era.displayOrigin
  const tick = era.direction === 'down' ? era.epochTick - offset : era.epochTick + offset
  return eraContainsTick(era, tick) ? tick : null
}

export const EARTH_WORLD_CALENDAR: Readonly<WorldCalendarConfig> = Object.freeze({
  id: 'gregorian-astronomical',
  label: 'BCE / CE (astronomical numbering)',
  unitLabel: 'year',
  epochTick: 0,
  minTick: -9999,
  maxTick: null,
  defaultTick: 100,
  eras: Object.freeze([
    Object.freeze({
      id: 'bce',
      label: 'Before Common Era',
      shortLabel: 'BCE',
      aliases: Object.freeze(['BC', 'B']),
      direction: 'down' as const,
      startTick: null,
      endTick: 0,
      displayOrigin: 1,
      placement: 'suffix' as const,
    }),
    Object.freeze({
      id: 'ce',
      label: 'Common Era',
      shortLabel: 'CE',
      aliases: Object.freeze(['AD', 'C']),
      direction: 'up' as const,
      startTick: 1,
      endTick: null,
      displayOrigin: 1,
      placement: 'suffix' as const,
    }),
  ]),
  scrubberMilestones: Object.freeze([]),
})

export class WorldCalendar {
  readonly id: string
  readonly label: string
  readonly unitLabel: string
  readonly epochTick: number
  readonly minTick: number | null
  readonly maxTick: number | null
  readonly defaultTick: number
  readonly eras: readonly WorldCalendarEra[]
  readonly scrubberMilestones: readonly WorldCalendarMilestone[]

  private readonly hasNoYearZeroAxis: boolean
  private readonly suffixPattern: RegExp | null
  private readonly prefixPattern: RegExp | null
  private readonly eraByToken: ReadonlyMap<string, WorldCalendarEra>

  constructor(config: WorldCalendarConfig = EARTH_WORLD_CALENDAR) {
    const source = config && typeof config === 'object' ? config : EARTH_WORLD_CALENDAR
    const rawEras = Array.isArray(source.eras) && source.eras.length > 0 ? source.eras : EARTH_WORLD_CALENDAR.eras
    const epochTick = typeof source.epochTick === 'number' && Number.isSafeInteger(source.epochTick) ? source.epochTick : 0
    const upEraCount = rawEras.filter((era) => era?.direction !== 'down').length

    this.id = isNonEmptyString(source.id) ? source.id.trim() : 'custom-calendar'
    this.label = isNonEmptyString(source.label)
      ? source.label.trim()
      : (isNonEmptyString(source.name) ? source.name.trim() : this.id)
    this.unitLabel = isNonEmptyString(source.unitLabel) ? source.unitLabel.trim() : 'year'
    this.epochTick = epochTick
    this.minTick = normalizeNullableTick(source.minTick)
    this.maxTick = normalizeNullableTick(source.maxTick)
    this.defaultTick = typeof source.defaultTick === 'number' && Number.isSafeInteger(source.defaultTick)
      ? source.defaultTick
      : epochTick
    this.eras = Object.freeze(rawEras.map((era, index) => normalizeEra(era, index, epochTick, upEraCount)))
    this.scrubberMilestones = normalizeMilestones(source.scrubberMilestones)

    const downZeroEra = this.eras.find((era) => era.direction === 'down' && era.endTick === 0 && era.displayOrigin === 1) ?? null
    const upOneEra = this.eras.find((era) => era.direction === 'up' && era.startTick === 1 && era.displayOrigin === 1) ?? null
    this.hasNoYearZeroAxis = Boolean(downZeroEra && upOneEra)

    const tokenEntries: { key: string; pattern: string; era: WorldCalendarEra }[] = []
    for (const era of this.eras) {
      for (const token of era.tokens) {
        tokenEntries.push({
          key: token.toLowerCase(),
          pattern: escapeRegExp(token).replace(/\s+/gu, '\\s+'),
          era,
        })
      }
    }
    tokenEntries.sort((left, right) => right.key.length - left.key.length || left.key.localeCompare(right.key))
    const alternation = tokenEntries.map((entry) => entry.pattern).join('|')
    this.suffixPattern = alternation ? new RegExp(`^(\\d{1,9})\\s*(${alternation})$`, 'iu') : null
    this.prefixPattern = alternation ? new RegExp(`^(${alternation})\\s*(\\d{1,9})$`, 'iu') : null
    this.eraByToken = new Map(tokenEntries.map((entry) => [entry.key, entry.era]))
  }

  private resolvedBounds(options: WorldCalendarBoundsOptions = {}): { min: number; max: number } {
    const min = options.minTick !== undefined ? options.minTick : this.minTick
    const max = options.maxTick !== undefined ? options.maxTick : this.maxTick
    return {
      min: min === null || min === undefined ? Number.NEGATIVE_INFINITY : min,
      max: max === null || max === undefined ? Number.POSITIVE_INFINITY : max,
    }
  }

  eraForTick(tick: number): WorldCalendarEra | null {
    if (!Number.isSafeInteger(tick)) return null
    for (const era of this.eras) {
      if (eraContainsTick(era, tick)) return era
    }
    const first = this.eras[0]
    if (first && first.startTick !== null && tick < first.startTick) return first
    return this.eras.at(-1) ?? null
  }

  isValidTick(tick: number, options: WorldCalendarBoundsOptions = {}): boolean {
    if (!Number.isSafeInteger(tick)) return false
    const { min, max } = this.resolvedBounds(options)
    return tick >= min && tick <= max
  }

  formatTick(tick: number): string {
    if (!Number.isSafeInteger(tick)) return ''
    const era = this.eraForTick(tick)
    if (!era) return formatMagnitude(tick)
    return formatEraDisplay(era, tick)
  }

  formatSpan(startTick: number | null | undefined, endTick: number | null | undefined): string {
    const start = typeof startTick === 'number' ? startTick : null
    const end = typeof endTick === 'number' ? endTick : null
    if (start === null && end === null) return 'No date is available'
    if (start === null) return `Until ${this.formatTick(end as number)}`
    if (end === null) return `From ${this.formatTick(start)}`
    if (start === end) return this.formatTick(start)
    return `${this.formatTick(start)} – ${this.formatTick(end)}`
  }

  parseEntry(text: string, options: WorldCalendarBoundsOptions = {}): WorldCalendarParseEntry {
    const cleaned = String(text ?? '').trim().replaceAll(',', '').replace(/\s+/gu, ' ')
    if (!cleaned) return { kind: 'invalid' }

    const checkRange = (tick: number | null): WorldCalendarParseEntry => {
      if (tick === null || !Number.isSafeInteger(tick)) return { kind: 'invalid' }
      return this.isValidTick(tick, options) ? { kind: 'ok', tick } : { kind: 'out-of-range' }
    }

    if (this.suffixPattern) {
      const suffixMatch = cleaned.match(this.suffixPattern)
      if (suffixMatch) {
        const number = Number(suffixMatch[1])
        const era = this.eraByToken.get(suffixMatch[2].replace(/\s+/gu, ' ').toLowerCase())
        if (!era) return { kind: 'invalid' }
        return checkRange(tickFromEraNumber(era, number))
      }
    }

    if (this.prefixPattern) {
      const prefixMatch = cleaned.match(this.prefixPattern)
      if (prefixMatch) {
        const era = this.eraByToken.get(prefixMatch[1].replace(/\s+/gu, ' ').toLowerCase())
        const number = Number(prefixMatch[2])
        if (!era) return { kind: 'invalid' }
        return checkRange(tickFromEraNumber(era, number))
      }
    }

    const bareMatch = cleaned.match(/^(-?\d{1,9})$/u)
    if (!bareMatch) return { kind: 'invalid' }
    const value = Number(bareMatch[1])
    if (!Number.isSafeInteger(value)) return { kind: 'invalid' }

    if (this.hasNoYearZeroAxis) {
      if (value === 0) return { kind: 'invalid' }
      const tick = value < 0 ? 1 + value : value
      return checkRange(tick)
    }

    return checkRange(value)
  }

  parseInput(text: string, options: WorldCalendarBoundsOptions = {}): number | null {
    const entry = this.parseEntry(text, options)
    return entry.kind === 'ok' ? entry.tick : null
  }
}

export function createWorldCalendar(config: WorldCalendarConfig | WorldCalendar = EARTH_WORLD_CALENDAR): WorldCalendar {
  return config instanceof WorldCalendar ? config : new WorldCalendar(config)
}

export function formatWorldTick(tick: number, config: WorldCalendarConfig | WorldCalendar = EARTH_WORLD_CALENDAR): string {
  return createWorldCalendar(config).formatTick(tick)
}

export function formatWorldSpan(
  startTick: number | null | undefined,
  endTick: number | null | undefined,
  config: WorldCalendarConfig | WorldCalendar = EARTH_WORLD_CALENDAR,
): string {
  return createWorldCalendar(config).formatSpan(startTick, endTick)
}

export function parseWorldTickInput(
  text: string,
  config: WorldCalendarConfig | WorldCalendar = EARTH_WORLD_CALENDAR,
  options: WorldCalendarBoundsOptions = {},
): number | null {
  return createWorldCalendar(config).parseInput(text, options)
}
