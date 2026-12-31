#!/usr/bin/env node
// Proves the catalog's chaptered-prose editions against their pinned files, the way an install
// will: each file is the pinned size and SHA-256, and the edition read from those files has the
// divisions, paragraphs, words, notes and division titles its validator pins. Run it after a
// change to a shared format reader, before the change is merged: a validator one paragraph off
// shows here and not first at a reader's install.
//
//   node scripts/data/check-prose-editions.mjs <folder of pinned files> [format or resource id ...]
//
// The folder holds <resource id>/<asset id>, as pin-prose-source.mjs saves them (PIN_SAVE_DIR);
// a file that is missing or is not the pinned bytes is downloaded from its pinned address, or read
// from the copy kept in the repository when the asset names one (a produced text, until its
// release is served), as an install does.
// With no format or id, every chaptered-prose edition in the catalog is checked.
//
//   node scripts/data/check-prose-editions.mjs ../pins gutenberg-html

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { historicalLiteratureEdition } from '../../server/corpus/historical-literature-works.mjs'
import { releaseResourceCatalog } from '../../server/resource-catalog.mjs'
import { validateChapteredEdition } from '../../server/validators.mjs'

const USER_AGENT = 'OfflineCorpusBuilder/1.0'
const [folder, ...filters] = process.argv.slice(2)
if (!folder) throw new Error('Name the folder of pinned files.')

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function download(url) {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(url, { headers: { 'user-agent': USER_AGENT } })
    if (response.ok) return Buffer.from(await response.arrayBuffer())
    if (attempt >= 5 || (response.status !== 429 && response.status < 500)) throw new Error(`${url} answered ${response.status}.`)
    await new Promise((resolve) => setTimeout(resolve, attempt * 2000))
  }
}

// The pinned bytes of one asset: the saved file when it is the pinned one, else a fresh download.
async function pinnedBytes(resourceId, asset) {
  const path = join(folder, resourceId, asset.id)
  const saved = await readFile(path).catch(() => null)
  if (saved && saved.length === asset.bytes && sha256(saved) === asset.sha256) return saved
  const copy = asset.reviewedSource ? await readFile(new URL(`../../${asset.reviewedSource}`, import.meta.url)).catch(() => null) : null
  if (copy && copy.length === asset.bytes && sha256(copy) === asset.sha256) return copy
  const fresh = await download(asset.url)
  if (fresh.length !== asset.bytes || sha256(fresh) !== asset.sha256) throw new Error(`${asset.url} no longer serves the pinned file (${fresh.length} bytes, ${sha256(fresh)}).`)
  await mkdir(join(folder, resourceId), { recursive: true })
  await writeFile(path, fresh)
  return fresh
}

let checked = 0
const failures = []
for (const resource of releaseResourceCatalog) {
  const validator = resource.validator
  if (validator?.kind !== 'chaptered-prose') continue
  const edition = historicalLiteratureEdition(validator.workId, validator.editionId)
  if (filters.length > 0 && !filters.includes(resource.id) && !filters.includes(edition?.format)) continue
  checked += 1
  try {
    if (!edition) throw new Error(`${validator.editionId} is not an edition of ${validator.workId}.`)
    const assets = new Map()
    for (const assetId of edition.assetIds) {
      const asset = resource.assets.find((candidate) => candidate.id === assetId)
      if (!asset) throw new Error(`The catalog entry does not pin the asset ${assetId}.`)
      assets.set(assetId, await pinnedBytes(resource.id, asset))
    }
    // The names pack is proven at install with the text; here the text alone is measured.
    const { names: _names, ...text } = validator
    const scope = validateChapteredEdition(edition, assets, text)
    console.log(`ok    ${resource.id} (${edition.format}): ${scope.books} divisions, ${scope.units} paragraphs, ${scope.words} words, ${scope.footnotes} notes`)
  } catch (error) {
    failures.push(resource.id)
    console.log(`FAIL  ${resource.id} (${edition?.format ?? 'no edition'}): ${error.message}${error.details ? ` ${JSON.stringify(error.details)}` : ''}`)
  }
}
console.log(`${checked} checked, ${failures.length} failed${failures.length > 0 ? `: ${failures.join(', ')}` : ''}`)
if (checked === 0) throw new Error('No chaptered-prose edition matches.')
if (failures.length > 0) process.exitCode = 1
