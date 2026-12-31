import { BookOpenIcon, CircleStackIcon, Cog6ToothIcon, DocumentTextIcon, GlobeAltIcon, ShareIcon, UserGroupIcon } from '@heroicons/react/16/solid'

import type { AppRouteView } from './app-routes'

// The places a reader can be. Five of them are rail destinations; Search is reached through
// the one search field, and Library sits quietly in the rail's footer.
export type StudyView = AppRouteView

// The rail's destinations, in order: four ways into history (text, map, cast, lines), then the
// reader's own writing. The rail renders exactly these; nothing else ever enters it.
// `shortLabel` is the phone tab's visible word; the full label stays its accessible name.
export const PRIMARY_NAVIGATION_ITEMS = [
  { identifier: 'reading', label: 'Reading', shortLabel: 'Reading', icon: BookOpenIcon },
  { identifier: 'atlas', label: 'Atlas', shortLabel: 'Atlas', icon: GlobeAltIcon },
  { identifier: 'people', label: 'People & places', shortLabel: 'People', icon: UserGroupIcon },
  { identifier: 'lineage', label: 'Lineage', shortLabel: 'Lineage', icon: ShareIcon },
  { identifier: 'notes', label: 'Notes', shortLabel: 'Notes', icon: DocumentTextIcon },
] as const satisfies readonly { identifier: StudyView; label: string; shortLabel: string; icon: unknown }[]

// The footer destinations: the books and maps on this device, and Settings.
export const LIBRARY_NAVIGATION_ITEM = { identifier: 'library', label: 'Library', icon: CircleStackIcon } as const
export const SETTINGS_NAVIGATION_ITEM = { identifier: 'settings', label: 'Settings', icon: Cog6ToothIcon } as const
