// What the move of study lists and reading notes into Notes left behind for the application:
// how it went (shown once as a toast), and which Note each retired study list became (so an
// old #/list/<id> link still opens the right thing). Both are read-only questions to the
// local server (server/notes/notebook-api.mjs).
import { preferences } from '../preferences.ts'
import { apiUrl } from '../resources/api-url.ts'

const BASE = '/api/library/notebook'

export interface NotesMigrationOutcome {
  status: 'migrated' | 'up-to-date' | 'nothing-to-migrate' | 'failed'
  summaryNoteId?: string | null
}

export async function fetchNotesMigration(signal?: AbortSignal): Promise<NotesMigrationOutcome> {
  const response = await fetch(apiUrl(`${BASE}/migration`), { cache: 'no-store', signal })
  if (!response.ok) throw new Error(`The migration outcome could not be read (${response.status}).`)
  return await response.json() as NotesMigrationOutcome
}

// The Note a retired study list became, or null when the list is unknown.
export async function fetchLegacyListNote(listId: string, signal?: AbortSignal): Promise<string | null> {
  const response = await fetch(apiUrl(`${BASE}/legacy-lists/${encodeURIComponent(listId)}`), { cache: 'no-store', signal })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`The saved list could not be looked up (${response.status}).`)
  const payload = await response.json() as { noteId?: unknown }
  return typeof payload.noteId === 'string' && payload.noteId.length > 0 ? payload.noteId : null
}

const NOTICE_STORAGE_KEY = 'memex-study-migration-notice'

// The toast appears once per migration summary on this device.
export function migrationNoticeShown(summaryNoteId: string): boolean {
  try {
    return preferences.getItem(NOTICE_STORAGE_KEY) === summaryNoteId
  } catch {
    return false
  }
}

export function rememberMigrationNotice(summaryNoteId: string) {
  try {
    preferences.setItem(NOTICE_STORAGE_KEY, summaryNoteId)
  } catch {
    // Without storage the notice may appear again next launch; nothing is lost.
  }
}
