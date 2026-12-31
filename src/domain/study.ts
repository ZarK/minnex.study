export type StudyListOrdering = 'input' | 'canonical' | 'event-time' | 'spatial'

export interface PassageAddress {
  canonicalAddress: string
  displayAddress: string
  // The passage's collection-level identity ("Bible", "Odyssey") — the primary source label a
  // row shows. A Study List belongs to its collection; which stored edition materialized the
  // entry is a detail, carried in sourceDetail below.
  sourceName: string
  // The full, untruncated edition name ("American Standard Version (1901)"), offered as
  // secondary detail (tooltip / inspector line) when it genuinely matters — never the row's
  // primary identity.
  sourceDetail?: string
  // Every edition this passage matched in, as chip labels (a deduped saved-search row,
  // mockup 22). Absent renders the plain collection identity instead.
  editionLabels?: readonly string[]
}

export interface StudyListEntryDetails {
  identifier: string
  passage: PassageAddress
  summary: string
  tags: readonly string[]
}

export interface StudyListDetails {
  entries: readonly StudyListEntryDetails[]
  identifier: string
  live: boolean
  note: string
  title: string
}

export type ConfidenceLevel = 'confirmed' | 'uncertain'

export interface JourneyStop {
  confidence: ConfidenceLevel
  identifier: string
  name: string
  passageCount: number
  position: { x: number; y: number }
}

export interface TimelineRange {
  confidence: ConfidenceLevel
  end: number
  identifier: string
  start: number
}

