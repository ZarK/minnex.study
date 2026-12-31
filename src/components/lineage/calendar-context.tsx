import { createContext, useContext, type ReactNode } from 'react'

import { EARTH_WORLD_CALENDAR, createWorldCalendar, type WorldCalendar } from '../../domain/world-calendar'
import { formatHistoricalYear, parseHistoricalYearInput } from '../atlas/world/year-format'

export interface LineageWorldContextValue {
  worldId: string
  worldTitle: string
  sourceLabel: string
  calendar: WorldCalendar
  formatYear: (tick: number) => string
  parseYear: (text: string) => number | null
}

const DEFAULT_CALENDAR = createWorldCalendar(EARTH_WORLD_CALENDAR)

const DEFAULT_LINEAGE_WORLD: LineageWorldContextValue = {
  worldId: 'earth',
  worldTitle: 'Earth',
  sourceLabel: 'Wikidata',
  calendar: DEFAULT_CALENDAR,
  formatYear: formatHistoricalYear,
  parseYear: parseHistoricalYearInput,
}

const LineageWorldContext = createContext<LineageWorldContextValue>(DEFAULT_LINEAGE_WORLD)

export function LineageWorldProvider({
  value,
  children,
}: {
  value: LineageWorldContextValue
  children: ReactNode
}) {
  return <LineageWorldContext.Provider value={value}>{children}</LineageWorldContext.Provider>
}

export function useLineageWorld(): LineageWorldContextValue {
  return useContext(LineageWorldContext)
}
