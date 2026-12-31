// Declarative multi-era calendar engine consuming the `calendar` block of `minnex.study-world/1`.
//
// Every world defines one signed integer tick axis and one or more eras with `direction: 'down' | 'up'`,
// optional bounds `[startTick, endTick]`, and a `displayOrigin` (1 for no-year-zero historical calendars
// like Earth BCE/CE or Iron Reckoning, 0 for zero-origin calendars like Star Wars ABY).
// Zero external dependencies so server modules and tests share one exact implementation.

function formatMagnitude(magnitude) {
  return magnitude >= 10_000 ? magnitude.toLocaleString('en-US') : String(magnitude)
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function normalizeNullableTick(value) {
  if (value === null || value === undefined) return null
  if (!Number.isSafeInteger(value)) throw new Error(`WORLD_CALENDAR_TICK_INVALID:${value}`)
  return value
}

function normalizeEra(raw, index, epochTick, upEraCount) {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`WORLD_CALENDAR_ERA_INVALID:${index}`)
  }
  const id = isNonEmptyString(raw.id) ? raw.id.trim() : `era-${index + 1}`
  const shortLabel = isNonEmptyString(raw.shortLabel)
    ? raw.shortLabel.trim()
    : (isNonEmptyString(raw.short) ? raw.short.trim() : id.toUpperCase())
  const label = isNonEmptyString(raw.label)
    ? raw.label.trim()
    : (isNonEmptyString(raw.name) ? raw.name.trim() : shortLabel)
  const direction = raw.direction === 'down' ? 'down' : 'up'
  const startTick = normalizeNullableTick(raw.startTick)
  const endTick = normalizeNullableTick(raw.endTick)
  if (startTick !== null && endTick !== null && startTick > endTick) {
    throw new Error(`WORLD_CALENDAR_ERA_RANGE_INVALID:${id}`)
  }
  const displayOrigin = raw.displayOrigin === undefined
    ? 1
    : (Number.isSafeInteger(raw.displayOrigin) && raw.displayOrigin >= 0 ? raw.displayOrigin : 1)
  const anchorTick = Number.isSafeInteger(raw.epochTick)
    ? raw.epochTick
    : (direction === 'down' ? (endTick ?? epochTick) : (startTick ?? epochTick))

  const explicitPlacement = raw.placement === 'prefix' || raw.placement === 'suffix'
    ? raw.placement
    : (raw.labelPosition === 'prefix' || raw.labelPosition === 'suffix' ? raw.labelPosition : null)
  const placement = explicitPlacement ?? (direction === 'down' ? 'suffix' : (upEraCount >= 2 ? 'prefix' : 'suffix'))

  const aliases = Array.isArray(raw.aliases)
    ? raw.aliases.filter(isNonEmptyString).map((value) => value.trim())
    : []

  const tokenSet = new Set([shortLabel, label, id, ...aliases].map((token) => token.replace(/\s+/gu, ' ').trim()).filter(Boolean))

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

function normalizeMilestones(rawList) {
  if (!Array.isArray(rawList)) return Object.freeze([])
  const list = []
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

function eraContainsTick(era, tick) {
  if (era.startTick !== null && tick < era.startTick) return false
  if (era.endTick !== null && tick > era.endTick) return false
  return true
}

function formatEraDisplay(era, tick) {
  const magnitude = era.direction === 'down'
    ? (era.epochTick - tick) + era.displayOrigin
    : (tick - era.epochTick) + era.displayOrigin
  const formattedNumber = formatMagnitude(magnitude)
  return era.placement === 'prefix'
    ? `${era.shortLabel} ${formattedNumber}`
    : `${formattedNumber} ${era.shortLabel}`
}

function tickFromEraNumber(era, displayNumber) {
  if (!Number.isSafeInteger(displayNumber) || displayNumber < era.displayOrigin) return null
  const offset = displayNumber - era.displayOrigin
  const tick = era.direction === 'down' ? era.epochTick - offset : era.epochTick + offset
  return eraContainsTick(era, tick) ? tick : null
}

export const EARTH_WORLD_CALENDAR = Object.freeze({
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
      direction: 'down',
      startTick: null,
      endTick: 0,
      displayOrigin: 1,
      placement: 'suffix',
    }),
    Object.freeze({
      id: 'ce',
      label: 'Common Era',
      shortLabel: 'CE',
      aliases: Object.freeze(['AD', 'C']),
      direction: 'up',
      startTick: 1,
      endTick: null,
      displayOrigin: 1,
      placement: 'suffix',
    }),
  ]),
  scrubberMilestones: Object.freeze([]),
})

export class WorldCalendar {
  constructor(config = EARTH_WORLD_CALENDAR) {
    const source = config && typeof config === 'object' ? config : EARTH_WORLD_CALENDAR
    const rawEras = Array.isArray(source.eras) && source.eras.length > 0 ? source.eras : EARTH_WORLD_CALENDAR.eras
    const epochTick = Number.isSafeInteger(source.epochTick) ? source.epochTick : 0
    const upEraCount = rawEras.filter((era) => era?.direction !== 'down').length

    this.id = isNonEmptyString(source.id) ? source.id.trim() : 'custom-calendar'
    this.label = isNonEmptyString(source.label)
      ? source.label.trim()
      : (isNonEmptyString(source.name) ? source.name.trim() : this.id)
    this.unitLabel = isNonEmptyString(source.unitLabel) ? source.unitLabel.trim() : 'year'
    this.epochTick = epochTick
    this.minTick = normalizeNullableTick(source.minTick)
    this.maxTick = normalizeNullableTick(source.maxTick)
    this.defaultTick = Number.isSafeInteger(source.defaultTick) ? source.defaultTick : epochTick
    this.eras = Object.freeze(rawEras.map((era, index) => normalizeEra(era, index, epochTick, upEraCount)))
    this.scrubberMilestones = normalizeMilestones(source.scrubberMilestones)

    // Detect the historical no-year-zero split (a countdown era ending at 0 with displayOrigin 1
    // immediately followed by a count-up era starting at 1 with displayOrigin 1).
    this.downZeroEra = this.eras.find((era) => era.direction === 'down' && era.endTick === 0 && era.displayOrigin === 1) ?? null
    this.upOneEra = this.eras.find((era) => era.direction === 'up' && era.startTick === 1 && era.displayOrigin === 1) ?? null
    this.hasNoYearZeroAxis = Boolean(this.downZeroEra && this.upOneEra)

    // Precompute case-insensitive era lookup sorted longest-token-first so multi-word or longer
    // era codes ("FoA", "BCE", "Third Age") win cleanly over shorter prefixes ("B", "C").
    const tokenEntries = []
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
    this.tokenEntries = Object.freeze(tokenEntries)
    const alternation = tokenEntries.map((entry) => entry.pattern).join('|')
    this.suffixPattern = alternation ? new RegExp(`^(\\d{1,9})\\s*(${alternation})$`, 'iu') : null
    this.prefixPattern = alternation ? new RegExp(`^(${alternation})\\s*(\\d{1,9})$`, 'iu') : null
    this.eraByToken = new Map(tokenEntries.map((entry) => [entry.key, entry.era]))
  }

  #resolvedBounds(options = {}) {
    const min = options.minTick !== undefined ? options.minTick : this.minTick
    const max = options.maxTick !== undefined ? options.maxTick : this.maxTick
    return {
      min: min === null || min === undefined ? Number.NEGATIVE_INFINITY : min,
      max: max === null || max === undefined ? Number.POSITIVE_INFINITY : max,
    }
  }

  eraForTick(tick) {
    if (!Number.isSafeInteger(tick)) return null
    for (const era of this.eras) {
      if (eraContainsTick(era, tick)) return era
    }
    // Nearest boundary fallback if a tick falls outside declared era ranges.
    const first = this.eras[0]
    if (first && first.startTick !== null && tick < first.startTick) return first
    return this.eras.at(-1) ?? null
  }

  isValidTick(tick, options = {}) {
    if (!Number.isSafeInteger(tick)) return false
    const { min, max } = this.#resolvedBounds(options)
    return tick >= min && tick <= max
  }

  formatTick(tick) {
    if (!Number.isSafeInteger(tick)) throw new Error(`INTERNAL_YEAR_INVALID:${tick}`)
    const era = this.eraForTick(tick)
    if (!era) return formatMagnitude(tick)
    return formatEraDisplay(era, tick)
  }

  formatSpan(startTick, endTick) {
    const start = startTick === undefined ? null : startTick
    const end = endTick === undefined ? null : endTick
    if (start === null && end === null) return 'No date is available'
    if (start === null) return `Until ${this.formatTick(end)}`
    if (end === null) return `From ${this.formatTick(start)}`
    if (start === end) return this.formatTick(start)
    return `${this.formatTick(start)} – ${this.formatTick(end)}`
  }

  parseEntry(text, options = {}) {
    const cleaned = String(text ?? '').trim().replaceAll(',', '').replace(/\s+/gu, ' ')
    if (!cleaned) return { kind: 'invalid' }

    const checkRange = (tick) => {
      if (tick === null || !Number.isSafeInteger(tick)) return { kind: 'invalid' }
      return this.isValidTick(tick, options) ? { kind: 'ok', tick } : { kind: 'out-of-range' }
    }

    // 1. "<number> <era>" (e.g. "3019 TA", "19 BBY", "450 BCE", "0 ABY")
    if (this.suffixPattern) {
      const suffixMatch = cleaned.match(this.suffixPattern)
      if (suffixMatch) {
        const number = Number(suffixMatch[1])
        const era = this.eraByToken.get(suffixMatch[2].replace(/\s+/gu, ' ').toLowerCase())
        if (!era) return { kind: 'invalid' }
        return checkRange(tickFromEraNumber(era, number))
      }
    }

    // 2. "<era> <number>" (e.g. "TA 3019", "FoA 12", "AD 117", "BCE 44")
    if (this.prefixPattern) {
      const prefixMatch = cleaned.match(this.prefixPattern)
      if (prefixMatch) {
        const era = this.eraByToken.get(prefixMatch[1].replace(/\s+/gu, ' ').toLowerCase())
        const number = Number(prefixMatch[2])
        if (!era) return { kind: 'invalid' }
        return checkRange(tickFromEraNumber(era, number))
      }
    }

    // 3. Bare signed integer (e.g. "1200", "-450", "0" when year zero is valid)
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

  parseInput(text, options = {}) {
    const entry = this.parseEntry(text, options)
    return entry.kind === 'ok' ? entry.tick : null
  }
}

export function createWorldCalendar(config = EARTH_WORLD_CALENDAR) {
  return config instanceof WorldCalendar ? config : new WorldCalendar(config)
}

export function formatWorldTick(tick, config = EARTH_WORLD_CALENDAR) {
  return createWorldCalendar(config).formatTick(tick)
}

export function formatWorldSpan(startTick, endTick, config = EARTH_WORLD_CALENDAR) {
  return createWorldCalendar(config).formatSpan(startTick, endTick)
}

export function parseWorldTickInput(text, config = EARTH_WORLD_CALENDAR, options = {}) {
  return createWorldCalendar(config).parseInput(text, options)
}
