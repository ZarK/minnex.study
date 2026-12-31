// The files of an installed edition that a reader reads.

/**
 * Which of a descriptor's files to read. Every file is read except an optional one (a book's names pack) that the
 * installed version does not list: a copy installed before its resource carried that file still reads.
 */
export async function installedOptionalAssets(resourceStore, descriptor) {
  const optional = descriptor.optionalAssetIds ?? []
  if (optional.length === 0) return () => true
  const manifest = await resourceStore.readActiveManifest(descriptor.resourceId)
  const listed = Array.isArray(manifest?.assets) ? new Set(manifest.assets.map((asset) => asset.id)) : null
  return (assetId) => !listed || !optional.includes(assetId) || listed.has(assetId)
}
