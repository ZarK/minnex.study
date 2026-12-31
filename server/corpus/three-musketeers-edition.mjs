// Reads the installed Three Musketeers edition the way the reading adapter does.
//
// The edition is many files (one per chapter), so the graph and atlas builders cannot read "the
// asset" as the single-file corpora do. They read every file the adapter's edition declares, in
// order, and parse them through the adapter itself, so names and places are always found in
// exactly the text a reader sees.

import { releaseResourceCatalog } from '../resource-catalog.mjs'
import { historicalLiteratureAdapter } from './historical-literature-adapter.mjs'
import { installedOptionalAssets } from './installed-assets.mjs'

export const THREE_MUSKETEERS_RESOURCE_ID = 'three-musketeers'
export const THREE_MUSKETEERS_WORK_ID = 'three-musketeers'

export function threeMusketeersEdition() {
  return workEdition(THREE_MUSKETEERS_WORK_ID)
}

/** The catalogue's description of a Work's edition (which resource and files hold it), without reading it. */
export function workEdition(workId) {
  return historicalLiteratureAdapter.editionsMetadata(releaseResourceCatalog).find((edition) => edition.workId === workId)
}

/** Reads a Work of the historical-literature corpus the way the reading adapter does. */
export async function readWorkEdition(resourceStore, workId) {
  const edition = workEdition(workId)
  if (!edition) throw new Error(`${workId} is missing from the resource catalog.`)
  const assets = []
  const installed = await installedOptionalAssets(resourceStore, edition)
  for (const assetId of edition.assetIds) {
    if (!installed(assetId)) continue
    const { bytes } = await resourceStore.readInstalledAsset(edition.resourceId, assetId)
    assets.push({ assetId, bytes })
  }
  return { parsed: historicalLiteratureAdapter.parseEdition(assets, edition), edition }
}

/**
 * @param {object} resourceStore the installed-resource store (readInstalledAsset)
 * @returns {Promise<{ parsed: object, edition: object }>} rejects with the store's
 *   not-installed failure when the resource is absent
 */
export async function readThreeMusketeersEdition(resourceStore) {
  return readWorkEdition(resourceStore, THREE_MUSKETEERS_WORK_ID)
}
