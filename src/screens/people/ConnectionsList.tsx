import { ChevronDownIcon, ChevronUpDownIcon, ChevronUpIcon } from '@heroicons/react/16/solid'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'

import { graphConfidenceLabel, nodeKindStyle } from '../../components/graph/relationship-style'
import { mergeClassNames } from '../../components/merge-class-names'
import { relationshipWords, sortConnections, sourceWords, type Connection, type ConnectionSortKey } from './connections-model'

export interface ConnectionsListProperties {
  connections: readonly Connection[]
  focusName: string
  onSelect: (entityId: string) => void
  // Said once, above the table, when the loaded connections stopped at their size limit.
  partialNote?: string | null
  selectedId: string | null
}

const COLUMNS: readonly { key: Exclude<ConnectionSortKey, 'closeness'>; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'relationship', label: 'Relationship' },
  { key: 'source', label: 'Where it is told' },
  { key: 'confidence', label: 'How sure' },
  { key: 'debated', label: 'Debated' },
]

// Everyone linked with the person or place at the centre, as a table: the complete, accessible
// equivalent of the diagram. One tab stop for the rows (arrow keys, Home and End move between
// them; Enter or Space opens the name's card), and every column sorts. It starts closest first,
// the same order the diagram picks from.
export function ConnectionsList({ connections, focusName, onSelect, partialNote, selectedId }: ConnectionsListProperties) {
  const [sort, setSort] = useState<{ key: ConnectionSortKey; direction: 'ascending' | 'descending' }>({ key: 'closeness', direction: 'ascending' })
  const rows = useMemo(() => sortConnections(connections, sort.key, sort.direction, focusName), [connections, sort, focusName])
  const rowButtons = useRef<(HTMLButtonElement | null)[]>([])
  const selectedIndex = rows.findIndex((row) => row.id === selectedId)
  const [focusedIndex, setFocusedIndex] = useState(selectedIndex >= 0 ? selectedIndex : 0)
  // Focus follows the selection and the row set, never the other way round.
  useEffect(() => { setFocusedIndex(selectedIndex >= 0 ? selectedIndex : 0) }, [selectedIndex, rows.length])
  const rovingIndex = Math.min(focusedIndex, Math.max(rows.length - 1, 0))

  const focusRow = (index: number) => {
    const clamped = Math.min(Math.max(index, 0), rows.length - 1)
    setFocusedIndex(clamped)
    rowButtons.current[clamped]?.focus()
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTableSectionElement>) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); focusRow(rovingIndex + 1) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); focusRow(rovingIndex - 1) }
    else if (event.key === 'Home') { event.preventDefault(); focusRow(0) }
    else if (event.key === 'End') { event.preventDefault(); focusRow(rows.length - 1) }
  }

  const sortBy = (key: Exclude<ConnectionSortKey, 'closeness'>) => {
    setSort((current) => (current.key === key
      ? { key, direction: current.direction === 'ascending' ? 'descending' : 'ascending' }
      : { key, direction: 'ascending' }))
  }

  return (
    <div className="grid min-w-0 gap-3">
      {partialNote ? <p className="text-style-body text-pretty text-study-muted">{partialNote}</p> : null}
      <div className="min-w-0 overflow-x-auto rounded-xl bg-study-elevated inset-ring inset-ring-study-ink/8">
        <table className="w-full min-w-[40rem] text-left">
          <caption className="sr-only">{`Everyone linked with ${focusName}: the relationship in words, where it is told, how sure the sources are, and whether it is debated. Column headings sort the table.`}</caption>
          <thead>
            <tr className="border-b panel-divider text-style-body text-study-muted">
              {COLUMNS.map((column) => {
                const active = sort.key === column.key
                const SortIcon = active ? (sort.direction === 'ascending' ? ChevronUpIcon : ChevronDownIcon) : ChevronUpDownIcon
                return (
                  <th key={column.key} scope="col" aria-sort={active ? sort.direction : 'none'} className="px-3 py-1.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => sortBy(column.key)}
                      className="-mx-1 inline-flex min-h-9 items-center gap-1 rounded-md px-1 font-medium hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                    >
                      {column.label}
                      <SortIcon aria-hidden="true" className={mergeClassNames('size-4 fill-current', active ? 'text-study-ink' : 'text-study-dim')} />
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody onKeyDown={handleKeyDown} className="divide-y divide-study-ink/8">
            {rows.map((connection, index) => {
              const selected = connection.id === selectedId
              const kind = nodeKindStyle(connection.kind)
              const KindIcon = kind.icon
              return (
                <tr key={connection.id} className={selected ? 'bg-study-accent-soft' : undefined}>
                  <td className="px-3 py-2 align-top">
                    <button
                      ref={(element) => { rowButtons.current[index] = element }}
                      type="button"
                      tabIndex={index === rovingIndex ? 0 : -1}
                      aria-pressed={selected}
                      onFocus={() => setFocusedIndex(index)}
                      onClick={() => onSelect(connection.id)}
                      className="grid min-h-9 justify-items-start rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                    >
                      <span className="text-style-body font-medium text-study-ink underline decoration-study-ink/20 underline-offset-2 hover:decoration-study-ink/60">{connection.name}</span>
                      <span className="inline-flex items-center gap-1 text-style-meta">
                        <KindIcon aria-hidden="true" className="size-3.5 shrink-0" />
                        {kind.label}
                      </span>
                    </button>
                  </td>
                  <td className="px-3 py-2 align-top text-style-body text-pretty text-study-text">{relationshipWords(connection, focusName)}</td>
                  <td className="px-3 py-2 align-top text-style-body text-pretty text-study-muted">{sourceWords(connection)}</td>
                  <td className="px-3 py-2 align-top text-style-body whitespace-nowrap text-study-text">{connection.confidence ? graphConfidenceLabel(connection.confidence) : ''}</td>
                  <td className="px-3 py-2 align-top text-style-body whitespace-nowrap">
                    {connection.debated ? (
                      <span className="inline-flex items-center gap-1.5 text-study-debated-text">
                        <span aria-hidden="true" className="size-2.5 rounded-full bg-study-debated" />
                        Debated
                      </span>
                    ) : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
