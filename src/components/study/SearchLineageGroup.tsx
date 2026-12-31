import { useEffect, useState } from 'react'

import { formatHistoricalYear } from '../atlas/world/year-format'
import { tenureLabel, type LineageDate, type LineageOffice } from '../../domain/lineage'
import { LineageProblem, fetchLineageFind, type LineageFound } from '../../resources/lineage-api'

const ROW = 'flex min-h-11 w-full min-w-0 flex-col justify-center rounded-md px-3 py-1.5 text-left hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent'

const FOUND_NOTHING: LineageFound = { installed: true, people: [], offices: [] }

/** The rulers, people and offices of the installed lineage whose names match the search. */
export function useLineageFound(query: string): LineageFound {
  const [found, setFound] = useState<{ query: string; result: LineageFound } | null>(null)
  useEffect(() => {
    if (query.trim().length < 2) return
    const controller = new AbortController()
    fetchLineageFind(query, controller.signal)
      .then((result) => setFound({ query, result }))
      // Lineage is an addition to a search: where it cannot answer, the rest of the page stands.
      .catch((error: unknown) => { if (!controller.signal.aborted && !(error instanceof LineageProblem)) setFound(null) })
    return () => controller.abort()
  }, [query])
  return found?.query === query ? found.result : FOUND_NOTHING
}

export const lineageFoundCount = (found: LineageFound) => found.people.length + found.offices.length

const lifeSpan = (born?: LineageDate, died?: LineageDate) => (born || died ? `${born ? formatHistoricalYear(born.year) : '?'} to ${died ? formatHistoricalYear(died.year) : '?'}` : null)

// Rulers and offices as search rows: a person opens their line and family, an office opens its line.
export function SearchLineageGroup({ found, onOpenOffice, onOpenPerson }: { found: LineageFound; onOpenOffice: (office: LineageOffice) => void; onOpenPerson: (id: string) => void }) {
  return (
    <ol role="list" aria-label="Rulers & offices" className="grid gap-1">
      {found.people.map((person) => {
        const first = person.offices[0]
        const detail = [first ? `${first.label}${tenureLabel(first.start, first.end, formatHistoricalYear) ? `, ${tenureLabel(first.start, first.end, formatHistoricalYear)}` : ''}` : null, first ? null : lifeSpan(person.born, person.died)].filter(Boolean).join(' · ')
        return (
          <li key={`person-${person.id}`}>
            <button type="button" onClick={() => onOpenPerson(person.id)} className={ROW}>
              <span className="truncate text-style-body font-medium text-study-text">{person.label}</span>
              <span className="truncate text-style-meta text-study-muted">{detail || 'Person in a family line'}</span>
            </button>
          </li>
        )
      })}
      {found.offices.map((office) => (
        <li key={`office-${office.id}`}>
          <button type="button" onClick={() => onOpenOffice(office)} className={ROW}>
            <span className="truncate text-style-body font-medium text-study-text first-letter:uppercase">{office.label}</span>
            <span className="truncate text-style-meta text-study-muted">Office · {office.holders.toLocaleString('en-US')} holders</span>
          </button>
        </li>
      ))}
    </ol>
  )
}
