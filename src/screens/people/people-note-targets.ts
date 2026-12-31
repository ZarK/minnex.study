import { useEffect } from 'react'

import { publishNoteTargets } from '../../components/notes/note-action'
import type { NodeKind } from '../../domain/graph'
import type { LinkSuggestion } from '../../domain/notes'

export interface PersonInView {
  id: string
  name: string
  kind: NodeKind
  bookLabel: string | null
  selected: boolean
}

function groupOf(kind: NodeKind): LinkSuggestion['group'] {
  if (kind === 'person') return 'people'
  if (kind === 'place') return 'places'
  return 'more'
}

// Tells the docked Note's link picker who is on screen, so it can offer them under "Here": the
// selected name first, then the one the page or view is about. Offered, never attached unasked;
// cleared when the reader leaves People & places.
export function usePeopleNoteTargets(people: readonly PersonInView[]) {
  const key = JSON.stringify(people)
  useEffect(() => {
    const ordered = [...people].sort((left, right) => Number(right.selected) - Number(left.selected))
    const seen = new Set<string>()
    const targets: LinkSuggestion[] = []
    for (const person of ordered) {
      if (seen.has(person.id)) continue
      seen.add(person.id)
      targets.push({
        target: { kind: 'entity', entityId: person.id },
        group: groupOf(person.kind),
        label: person.name,
        detail: [person.selected ? 'Selected' : 'In view', person.bookLabel].filter(Boolean).join(' · '),
        entityKind: person.kind,
        linkedNoteCount: 0,
      })
    }
    publishNoteTargets({ surface: 'connections', targets })
    // Keyed on the content; the array is rebuilt on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  useEffect(() => () => publishNoteTargets({ surface: 'connections', targets: [] }), [])
}
