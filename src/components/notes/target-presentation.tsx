import { BookOpenIcon, CalendarIcon, DocumentTextIcon, MapIcon, MapPinIcon, PencilIcon, SparklesIcon, UserGroupIcon, UserIcon } from '@heroicons/react/16/solid'
import type { ComponentType, SVGProps } from 'react'

import type { LinkSuggestionGroup, NoteTarget } from '../../domain/notes'

type Icon = ComponentType<SVGProps<SVGSVGElement>>

// One neutral icon per kind of linked material, shared by the link picker, the note's footers,
// and the Note action. Kind is carried by shape and label, never by color. The same shapes
// mark the chips inside the note text (src/styles.css, `.note-link`).
export function targetIcon(target: NoteTarget, entityKind?: string): Icon {
  if (target.kind === 'reference') return BookOpenIcon
  if (target.kind === 'highlight') return PencilIcon
  if (target.kind === 'note') return DocumentTextIcon
  if (target.kind === 'feature') return MapIcon
  if (entityKind === 'place') return MapPinIcon
  if (entityKind === 'group') return UserGroupIcon
  if (entityKind === 'event' || entityKind === 'period') return CalendarIcon
  if (entityKind === 'person') return UserIcon
  return SparklesIcon
}

// The kind of a person, place, or group as a reader says it ("Place"), for a row's meta line.
export function entityKindLabel(entityKind: string | undefined): string {
  switch (entityKind) {
    case 'person': return 'Person'
    case 'place': return 'Place'
    case 'group': return 'Group'
    case 'event': return 'Event'
    case 'period': return 'Period'
    default: return 'Name'
  }
}

export const SUGGESTION_GROUP_LABELS: Record<LinkSuggestionGroup, string> = {
  passages: 'Passages',
  highlights: 'Highlights',
  notes: 'Notes',
  people: 'People',
  places: 'Places',
  more: 'More',
}

export const SUGGESTION_GROUP_ORDER: readonly LinkSuggestionGroup[] = ['passages', 'highlights', 'notes', 'people', 'places', 'more']
