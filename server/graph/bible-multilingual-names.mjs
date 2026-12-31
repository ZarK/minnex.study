// Compact CC0 multilingual Bible proper-name pack loader and language lookup.
// Reads `reviewed-sources/bible-multilingual-names.json` (format `minnex.bible-multilingual-names/1`,
// derived from Wikidata CC0 1.0 mapped onto STEPBible TIPNR + OpenBible identities) with mtime+size
// caching, and maps any Study Bible catalog editionId to its ISO 639-3 language code.

import { readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { editionsMetadata } from '../corpus/bible-adapter.mjs'
import { releaseResourceCatalog } from '../resource-catalog.mjs'

export const BIBLE_MULTILINGUAL_NAMES_FORMAT = 'minnex.bible-multilingual-names/1'

const DEFAULT_REPOSITORY_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
export const DEFAULT_BIBLE_MULTILINGUAL_NAMES_PATH = join(
  DEFAULT_REPOSITORY_ROOT,
  'reviewed-sources',
  'bible-multilingual-names.json',
)

const fileCache = new Map()
const catalogLanguageCache = new WeakMap()

// ISO 639-3 codes recognized directly if a caller passes a language code instead of an editionId.
const KNOWN_ISO639_3_RE = /^[a-z]{3}$/u

function editionLanguageMap(catalog = releaseResourceCatalog) {
  if (!Array.isArray(catalog)) return new Map()
  let map = catalogLanguageCache.get(catalog)
  if (!map) {
    map = new Map()
    for (const descriptor of editionsMetadata(catalog)) {
      if (descriptor.id && descriptor.language) map.set(descriptor.id, descriptor.language)
    }
    catalogLanguageCache.set(catalog, map)
  }
  return map
}

/**
 * Resolves a Bible editionId (e.g. `'ebible-noblb'`, `'ebible-russyn'`, `'ebible-hbowlc'`) to its
 * ISO 639-3 language code (`'nob'`, `'rus'`, `'hbo'`) from the release resource catalog.
 * Returns `null` when `editionId` is absent or unknown.
 *
 * @param {string | null | undefined} editionId
 * @param {Array<object>} [catalog]
 * @returns {string | null}
 */
export function editionLanguageForBible(editionId, catalog = releaseResourceCatalog) {
  if (typeof editionId !== 'string' || !editionId.trim()) return null
  const trimmed = editionId.trim()
  const fromCatalog = editionLanguageMap(catalog).get(trimmed)
  if (fromCatalog) return fromCatalog
  if (KNOWN_ISO639_3_RE.test(trimmed)) return trimmed
  return null
}

/** Clears the cached multilingual pack (for tests or hot reload). */
export function clearBibleMultilingualNamesCache() {
  fileCache.clear()
}

/**
 * Synchronously loads `reviewed-sources/bible-multilingual-names.json` with mtime + size caching.
 * Returns `null` gracefully if missing, unreadable, or invalid (never throws during reading).
 *
 * @param {string | null} [filePath]
 * @returns {{ format: string, languages: string[], nodes: Record<string, Record<string, string[]>>, byForm: Record<string, Record<string, string[]>>, byLabel: { person?: Record<string, Record<string, string[]>>, place?: Record<string, Record<string, string[]>> } } | null}
 */
export function loadBibleMultilingualNamesSync(filePath) {
  const resolvedPath = filePath === null || filePath === ''
    ? null
    : (typeof filePath === 'string'
        ? filePath
        : (process.env.MINNEX_STUDY_BIBLE_MULTILINGUAL_NAMES || DEFAULT_BIBLE_MULTILINGUAL_NAMES_PATH))
  if (!resolvedPath) return null

  let info
  try {
    info = statSync(resolvedPath)
  } catch {
    fileCache.delete(resolvedPath)
    return null
  }

  const cached = fileCache.get(resolvedPath)
  if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
    return cached.pack
  }

  try {
    const raw = JSON.parse(readFileSync(resolvedPath, 'utf8'))
    if (!raw || typeof raw !== 'object' || raw.format !== BIBLE_MULTILINGUAL_NAMES_FORMAT) {
      fileCache.delete(resolvedPath)
      return null
    }
    const pack = {
      format: raw.format,
      languages: Array.isArray(raw.languages) ? raw.languages : [],
      nodes: raw.nodes && typeof raw.nodes === 'object' ? raw.nodes : {},
      byForm: raw.byForm && typeof raw.byForm === 'object' ? raw.byForm : {},
      byLabel: raw.byLabel && typeof raw.byLabel === 'object' ? raw.byLabel : {},
    }
    fileCache.set(resolvedPath, { mtimeMs: info.mtimeMs, size: info.size, pack })
    return pack
  } catch {
    fileCache.delete(resolvedPath)
    return null
  }
}

function cleanCanonicalForm(form) {
  return String(form ?? '')
    .trim()
    .replace(/\s*\/-\s*/gu, '-')
    .replace(/\s*\/\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

/**
 * Returns localized name forms for one attested Bible reading entry (`nodeId`, its attested
 * English `canonicalForms`, and the reading edition's ISO 639-3 `language`).
 *
 * Strictly form-honest:
 *   - Secondary attested forms (`Christ`, `Messiah`, `Saul`, `Simon`, `Jacob`, `Zion`, etc.)
 *     expand via `pack.byForm[form][language]` for every language (including `eng` for
 *     `Christ <-> Messiah`).
 *   - Primary canonical node forms (`pack.nodes[nodeId][language]` and bare `pack.byLabel`
 *     fallback for minor homonymous figures) attach ONLY for non-English editions AND ONLY when
 *     `canonicalForms` actually attests the node's canonical proper name (so a demonym-only
 *     attestation like `Jew` on `Judah` never injects `Judah`'s personal name and never collides
 *     with `Judas` in Russian/Greek/Arabic).
 *
 * @param {ReturnType<typeof loadBibleMultilingualNamesSync>} pack
 * @param {string} nodeId
 * @param {readonly string[]} canonicalForms
 * @param {string | null} language
 * @param {{ label?: string, kind?: string } | null} [meta]
 * @returns {string[]}
 */
export function multilingualFormsForBibleEntry(pack, nodeId, canonicalForms, language, meta = null) {
  if (!pack || !language || !nodeId) return []
  const out = []
  const seen = new Set()
  const addAll = (list) => {
    if (!Array.isArray(list)) return
    for (const item of list) {
      if (typeof item === 'string' && item && !seen.has(item)) {
        seen.add(item)
        out.push(item)
      }
    }
  }

  const cleanedForms = (canonicalForms ?? []).map(cleanCanonicalForm).filter(Boolean)
  // Norwegian Nynorsk (`nno`) shares biblical proper-name orthography with Bokmål (`nob`)
  // whenever an entry does not carry a separate Nynorsk override.
  const lookupLanguages = language === 'nno' ? ['nno', 'nob'] : [language]

  // 1. Form-specific localizations (e.g. Christ -> Messias/Kristus/Христос/المسيح/基督/...,
  //    Saul -> Савл/شاول/..., Simon -> Симон/..., Zion -> Сион/..., Mount of Olives -> ...).
  for (const form of cleanedForms) {
    for (const lang of lookupLanguages) addAll(pack.byForm?.[form]?.[lang])
  }

  // 2. Node-level localizations for non-English editions when the verse attests the node's own
  //    canonical name (or collective node forms).
  if (language !== 'eng') {
    const cleanLabel = cleanCanonicalForm(meta?.label)
    const labelLower = cleanLabel.toLowerCase()
    const isCollectiveNode = nodeId.startsWith('bible:tipnr-collective:')
    const attestsCanonical = isCollectiveNode
      || !labelLower
      || cleanedForms.some((form) => form.toLowerCase() === labelLower)

    if (attestsCanonical) {
      for (const lang of lookupLanguages) addAll(pack.nodes?.[nodeId]?.[lang])
      const kindBucket = meta?.kind === 'person'
        ? pack.byLabel?.person
        : meta?.kind === 'place'
          ? pack.byLabel?.place
          : null
      if (kindBucket && cleanLabel) {
        for (const lang of lookupLanguages) addAll(kindBucket[cleanLabel]?.[lang])
      }
    }
  }

  return out
}
