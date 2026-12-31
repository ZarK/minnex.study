// A work pinned one volume at a time: each volume has a source module of its own, whose single
// file is called "text". Together they are the files of one edition, "volume-1", "volume-2", ….

/** The pinned file of each volume, in order, under the asset ids an edition's `volumes` name. */
export const volumeAssets = (...volumes) => volumes.map(([asset], index) => ({ ...asset, id: `volume-${index + 1}`, name: `volume-${index + 1}` }))
