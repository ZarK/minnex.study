// The installed text of a Work and the excerpts that print a name, shared by the build-time scripts
// that read a name pack against its book.

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { namePattern } from '../../server/corpus/prose-names.mjs'

function candidateAssetFilenames(folder, resource, assetId) {
  const candidates = []
  const add = (value) => {
    if (typeof value === 'string' && value.trim() && !candidates.includes(value)) candidates.push(value)
  }

  // 1. Catalog asset `name` (canonical filename written by ResourceStore, e.g. `kransen.txt` for assetId `text`).
  const catalogAsset = resource?.assets?.find((entry) => entry.id === assetId) ?? null
  if (catalogAsset?.name) {
    add(catalogAsset.name)
    add(catalogAsset.name.replace(/^.*\//u, ''))
  }

  // 2. Direct assetId conventions (single-file `text`, Standard Ebooks `<id>.xhtml` / `content.opf`, etc.).
  add(assetId)
  add(`${assetId}.xhtml`)
  add(`${assetId}.txt`)
  if (assetId === 'package') add('content.opf')
  add(assetId.replace(/^.*\//u, ''))

  // 3. Fallback to `minnex.pack.json` manifest files or unique `.txt`/`.xhtml` file for single-file text packs.
  if (assetId === 'text') {
    try {
      const manifest = JSON.parse(readFileSync(join(folder, 'minnex.pack.json'), 'utf8'))
      const textFiles = (manifest?.files ?? [])
        .map((entry) => entry?.path)
        .filter((filePath) => typeof filePath === 'string' && !filePath.endsWith('.names.json') && !filePath.endsWith('.json'))
      if (textFiles.length === 1) add(textFiles[0])
    } catch { /* manifest absent or unreadable */ }
    try {
      const dirFiles = readdirSync(folder).filter((name) => (
        !name.startsWith('.')
        && !name.endsWith('.names.json')
        && !name.endsWith('.json')
        && /\.(?:txt|xhtml|html|xml)$/iu.test(name)
      ))
      if (dirFiles.length === 1) add(dirFiles[0])
    } catch { /* directory listing unavailable */ }
  }

  return candidates
}

/**
 * The installed edition of a Work, parsed as the server parses it, from a folder of installed packs
 * (`<packs>/<resourceId>/<version>/`). Only the text is read: a names pack installed with it is left out,
 * so a build never reads the pack it replaces.
 */
export async function readInstalledEdition(root, workId, packs) {
  const { readWorkEdition } = await import(pathToFileURL(join(root, 'server/corpus/three-musketeers-edition.mjs')))
  const { releaseResourceCatalog } = await import(pathToFileURL(join(root, 'server/resource-catalog.mjs')))
  const resourceById = new Map(releaseResourceCatalog.map((resource) => [resource.id, resource]))
  const store = {
    // No optional file is listed as installed, so the reader takes the text files alone.
    async readActiveManifest() { return { assets: [] } },
    async readInstalledAsset(resourceId, assetId) {
      const base = join(packs, resourceId)
      const entries = readdirSync(base, { withFileTypes: true }).filter((entry) => !entry.name.startsWith('.'))
      const versionEntry = entries.find((entry) => entry.isDirectory() || entry.isSymbolicLink()) ?? entries[0]
      if (!versionEntry) throw new Error(`No installed version folder for ${resourceId}.`)
      const folder = join(base, versionEntry.name)
      const resource = resourceById.get(resourceId) ?? null
      for (const candidate of candidateAssetFilenames(folder, resource, assetId)) {
        try { return { bytes: readFileSync(join(folder, candidate)) } } catch { /* try the next name */ }
      }
      throw new Error(`No installed file ${assetId} for ${resourceId}.`)
    },
  }
  return readWorkEdition(store, workId)
}

/** The reading units of the installed edition of a Work, as the server reads it. */
export async function readWorkUnits(root, workId, packs) {
  const { parsed } = await readInstalledEdition(root, workId, packs)
  return parsed.books.flatMap((book) => book.units.map((unit) => unit.text))
}

// A form is found where the reading marks it: as a word of its own ("Ney" is not in "Sidney", and a possessive
// after a form, "Mzilikazi’s", still finds it), and wherever it stands in a script written without spaces (Chinese).
const formPattern = (form) => namePattern([form], 'u')

/**
 * Short excerpts, from different units, that print one of the forms: the first three, or with `spread` a few
 * taken evenly from everywhere the book prints it, so a name that means two things in one book shows both.
 */
export function excerptsOf(units, forms, { limit = 3, spread = false, notNames = [] } = {}) {
  const patterns = forms.map((form) => ({ form, pattern: formPattern(form) }))
  // Where the entry has phrases that are not it ("Santa María de la Cabeza"), a form inside one is no excerpt.
  const around = notNames.length > 0 ? namePattern([...forms, ...notNames].sort((left, right) => right.length - left.length), 'gu') : null
  const formatExcerpt = (snippet, leadIn, after = null) => {
    let clean = snippet.replace(/\s+/gu, ' ').trim()
    if (leadIn && !clean.startsWith(leadIn)) clean = `${leadIn} ${clean}`
    if (after && !clean.endsWith(after)) clean = `${clean} ${after}`
    return clean
  }
  const found = []
  for (const unit of units) {
    const text = typeof unit === 'string' ? unit : (unit?.text ?? '')
    const leadIn = typeof unit === 'string' ? null : (unit?.leadIn ?? null)
    const after = typeof unit === 'string' ? null : (unit?.after ?? null)
    if (!text) continue
    if (around) {
      for (const match of text.matchAll(around)) {
        if (!forms.includes(match[0])) continue
        found.push(formatExcerpt(text.slice(Math.max(0, match.index - 120), Math.min(text.length, match.index + match[0].length + 120)), leadIn, after))
        break
      }
    } else {
      for (const { form, pattern } of patterns) {
        const at = text.search(pattern)
        if (at >= 0) {
          found.push(formatExcerpt(text.slice(Math.max(0, at - 120), Math.min(text.length, at + form.length + 120)), leadIn, after))
          break
        }
      }
    }
    if (!spread && found.length >= limit) break
  }
  if (!spread || found.length <= limit) return found
  return Array.from({ length: limit }, (_, index) => found[Math.floor((index * (found.length - 1)) / (limit - 1))])
}
