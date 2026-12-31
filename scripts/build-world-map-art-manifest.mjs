import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repositoryRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const crosswalk = JSON.parse(await readFile(resolve(repositoryRoot, 'reviewed-sources/map-art/family-crosswalk.json'), 'utf8'))
const registers = ['world', 'region', 'battle']
const assets = []

for (const [family, entry] of Object.entries(crosswalk.families)) {
  if (!Array.isArray(entry.parts)
    || entry.parts.length < crosswalk.minimumPartSpritesPerFamily
    || entry.parts.length > crosswalk.maximumPartSpritesPerFamily) {
    throw new Error(`MAP_ART_PART_COUNT:${family}`)
  }
  const spriteIds = new Set()
  for (const [spriteId, subkit, assetName] of entry.parts) {
    if (spriteIds.has(spriteId)) throw new Error(`MAP_ART_DUPLICATE_SPRITE:${spriteId}`)
    spriteIds.add(spriteId)
    for (const register of registers) {
      const path = `assets/map-art/vegetation/${entry.artFamily}/${subkit}/${register}/${assetName}.png`
      await addPng(spriteId, path, 'vegetation', register, family, spriteId)
    }
  }
}
for (const part of crosswalk.reliefParts) {
  for (const register of registers) {
    await addPng(part, `assets/map-art/relief/${register}/${part}.png`, 'relief', register, null, part)
  }
}
for (const part of crosswalk.shoreParts) {
  for (const register of registers) {
    await addPng(`shore-${part}`, `assets/map-art/shore/${register}/${part}.png`, 'shore', register, null, `shore-${part}`)
  }
}

const output = `${JSON.stringify({
  version: 2,
  registers,
  minimumPartSpritesPerFamily: crosswalk.minimumPartSpritesPerFamily,
  maximumPartSpritesPerFamily: crosswalk.maximumPartSpritesPerFamily,
  assetCount: assets.length,
  assets,
}, null, 2)}\n`
if (process.argv.includes('--write')) {
  await writeFile(resolve(repositoryRoot, 'reviewed-sources/map-art/art-assets.json'), output)
  await writeFile(resolve(repositoryRoot, 'src/resources/world-map-art-assets.ts'), buildTypeScriptModule())
} else {
  process.stdout.write(output)
}

function buildTypeScriptModule() {
  const imports = assets.map((asset, index) => `import asset${index} from '../../${asset.path}?url'`).join('\n')
  const rows = assets.map((asset, index) => `  { id: ${JSON.stringify(asset.id)}, baseSprite: ${JSON.stringify(asset.baseSprite)}, kind: ${JSON.stringify(asset.kind)}, pixelRatio: ${asset.register === 'world' ? 4 : asset.register === 'region' ? 2 : 1}, url: asset${index} },`).join('\n')
  const familyParts = Object.fromEntries(Object.entries(crosswalk.families).map(([family, entry]) => [
    family,
    entry.parts.map(([spriteId]) => spriteId),
  ]))
  return `// This module mirrors the reviewed map-art crosswalk.\n// Every import is explicit so unreviewed art cannot enter the runtime bundle.\n\n${imports}\n\nexport interface WorldMapArtAsset {\n  id: string\n  baseSprite: string\n  kind: 'vegetation' | 'relief' | 'shore'\n  pixelRatio: number\n  url: string\n}\n\nexport const WORLD_MAP_ART_PART_SPRITES_BY_FAMILY = ${JSON.stringify(familyParts, null, 2)} as const\n\nexport const WORLD_MAP_ART_ASSETS: readonly WorldMapArtAsset[] = [\n${rows}\n]\n`
}

async function addPng(id, path, kind, register, family, baseSprite) {
  const bytes = await readFile(resolve(repositoryRoot, path))
  if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error(`MAP_ART_NOT_PNG:${path}`)
  if (![4, 6].includes(bytes[25])) throw new Error(`MAP_ART_PNG_ALPHA_MISSING:${path}`)
  assets.push({
    id: `${id}-${register}`,
    baseSprite,
    kind,
    ...(family ? { family } : {}),
    register,
    path,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    colorType: bytes[25],
  })
}
