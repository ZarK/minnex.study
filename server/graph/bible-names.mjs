// Loader for reviewed-sources/bible-names.json: canonical Wikidata item links (CC0 1.0)
// verified against exact STEPBible TIPNR person IDs so biblical figures such as Saint Peter
// (Q33923), King David (Q41370), Solomon (Q37085), Augustus (Q1405), Cyrus the Great (Q8423),
// and the Kings of Israel & Judah bridge cleanly between the Bible and Lineage.

import { readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const BIBLE_NAMES_PATH = fileURLToPath(new URL('../../reviewed-sources/bible-names.json', import.meta.url))
const QID_RE = /^Q\d+$/u

let cached = null

function emptyIndex() {
  return {
    byTipnrId: new Map(),
    byQid: new Map(),
  }
}

/** Loads and caches canonical Bible TIPNR -> Wikidata mappings from reviewed-sources/bible-names.json. */
export function loadBibleNames() {
  let stamp = null
  try {
    const stat = statSync(BIBLE_NAMES_PATH)
    stamp = `${stat.mtimeMs}:${stat.size}`
  } catch {
    return emptyIndex()
  }
  if (cached && cached.stamp === stamp) return cached.index

  try {
    const raw = JSON.parse(readFileSync(BIBLE_NAMES_PATH, 'utf8'))
    const byTipnrId = new Map()
    const byQid = new Map()
    for (const [tipnrId, entry] of Object.entries(raw?.people ?? {})) {
      const qid = typeof entry?.wikidataId === 'string' ? entry.wikidataId.trim() : ''
      if (!tipnrId.startsWith('bible:tipnr:') || !QID_RE.test(qid)) continue
      const normalized = Object.freeze({
        id: tipnrId,
        wikidataId: qid,
        label: typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : tipnrId,
        ...(typeof entry.role === 'string' && entry.role.trim() ? { role: entry.role.trim() } : {}),
        ...(typeof entry.wikidataLabel === 'string' && entry.wikidataLabel.trim() ? { wikidataLabel: entry.wikidataLabel.trim() } : {}),
      })
      byTipnrId.set(tipnrId, normalized)
      const list = byQid.get(qid) ?? []
      list.push(normalized)
      byQid.set(qid, list)
    }
    const index = { byTipnrId, byQid }
    cached = { stamp, index }
    return index
  } catch {
    return emptyIndex()
  }
}

/** Returns the verified Wikidata link and biblical role for one exact STEPBible TIPNR person ID, or null. */
export function bibleNameForNodeId(nodeId) {
  if (typeof nodeId !== 'string' || !nodeId.startsWith('bible:tipnr:')) return null
  return loadBibleNames().byTipnrId.get(nodeId) ?? null
}
