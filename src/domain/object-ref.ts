// One way to name anything a reader can point at, so every surface opens it the same way.
//
//   entity     a person, group, or place from the installed books (their page, #/people/<id>)
//   feature    a realm, city, find, or landscape drawn on the world map (the atlas card)
//   passage    a verse or range in a book (Reading, at that verse)
//   note       a Note (Notes)
//   highlight  an exact highlight (Reading, revealed)
//
// openObject in StudyApplication is the single dispatcher; surfaces never decide where a
// kind lives.

import type { FeatureKind, NoteTarget } from './notes'

export type ObjectRef =
  | { kind: 'entity'; entityId: string }
  | { kind: 'feature'; featureKind: FeatureKind; featureId: string; year?: number; label?: string }
  | { kind: 'passage'; corpusId: string; start: string; end?: string }
  | { kind: 'note'; noteId: string }
  | { kind: 'highlight'; highlightId: string }

export function objectRefFromNoteTarget(target: NoteTarget): ObjectRef {
  switch (target.kind) {
    case 'reference':
      return { kind: 'passage', corpusId: target.corpusId, start: target.start, end: target.end }
    case 'highlight':
      return { kind: 'highlight', highlightId: target.highlightId }
    case 'note':
      return { kind: 'note', noteId: target.noteId }
    case 'entity':
      return { kind: 'entity', entityId: target.entityId }
    case 'feature':
      return { kind: 'feature', featureKind: target.featureKind, featureId: target.featureId, year: target.year, label: target.label }
  }
}

// The atlas selection string for a map object (`sel=` in the atlas route).
export function featureSelection(featureKind: FeatureKind, featureId: string): string {
  return `${featureKind}:${featureId}`
}

export function parseFeatureSelection(selection: string | undefined): { featureKind: FeatureKind; featureId: string } | null {
  if (!selection) return null
  const colon = selection.indexOf(':')
  if (colon <= 0) return null
  const kind = selection.slice(0, colon)
  const id = selection.slice(colon + 1)
  if (!id || !['realm', 'city', 'find', 'landscape'].includes(kind)) return null
  return { featureKind: kind as FeatureKind, featureId: id }
}
