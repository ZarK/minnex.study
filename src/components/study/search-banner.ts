// The search status line, derived from each search answer itself (never from a status
// snapshot taken earlier). The rules are honesty rules:
//
// - A ready answer never banners -- nothing to warn about above a complete list.
// - While a real build runs, one calm progress line names the book being added
//   ("Adding The Three Musketeers to search…"), or says "Updating search…" when the build has
//   no single book (the first build after a start, a removal, several books at once).
// - An index that was never built is not "getting ready": the search that asked builds it,
//   and its answer says 'building' only while that build is actually still running.
// - A failed build warns only when there are no results to contradict; with a working list
//   on screen (notes and people still answer) the alarm would be the lie.
//
// Tests import this module directly under Node's type stripping, so only erasable
// TypeScript syntax may appear here (the domain import below is type-only and erased).

import type { IndexStatus, SearchMapStatus } from '../../domain/search'

export type SearchBannerKind = 'building' | 'error' | null

export interface SearchBanner {
  kind: Exclude<SearchBannerKind, null>
  message: string
}

// The failed-build line; the page pairs it with a "Try again" that repeats the search, which
// retries the build.
export const SEARCH_ERROR_MESSAGE = 'Search could not finish getting your books ready.'

export function searchBannerKind(indexStatus: IndexStatus | null | undefined, hasResults: boolean): SearchBannerKind {
  if (indexStatus === 'building') return 'building'
  if (indexStatus === 'error') return hasResults ? null : 'error'
  return null
}

export function searchBuildingMessage(bookLabel: string | null | undefined): string {
  const label = typeof bookLabel === 'string' ? bookLabel.trim() : ''
  return label ? `Adding ${label} to search…` : 'Updating search…'
}

// The progress line of a build that has no single book.
export const SEARCH_PREPARING_MESSAGE = searchBuildingMessage(null)

// The whole banner for one search answer, or null when there is nothing to say.
export function searchBanner(
  response: { indexStatus: IndexStatus; building?: { bookLabel: string | null } | null } | null | undefined,
  hasResults: boolean,
): SearchBanner | null {
  const kind = searchBannerKind(response?.indexStatus, hasResults)
  if (kind === 'building') return { kind, message: searchBuildingMessage(response?.building?.bookLabel) }
  if (kind === 'error') return { kind, message: SEARCH_ERROR_MESSAGE }
  return null
}

// The world map's own line on the results page, by the same rules: a calm progress line while
// its names are being read (or the map itself is being prepared), a warning only when its
// names could not be read and nothing from the map is on screen, and nothing at all when no
// world map is installed (search never asks the reader to add one).
export const SEARCH_MAP_BUILDING_MESSAGE = 'Adding the world map to search…'
export const SEARCH_MAP_ERROR_MESSAGE = 'Search could not look through the world map just now.'

export function searchMapBanner(mapStatus: SearchMapStatus | null | undefined, hasMapResults: boolean): SearchBanner | null {
  if (mapStatus === 'building') return { kind: 'building', message: SEARCH_MAP_BUILDING_MESSAGE }
  if (mapStatus === 'error' && !hasMapResults) return { kind: 'error', message: SEARCH_MAP_ERROR_MESSAGE }
  return null
}
