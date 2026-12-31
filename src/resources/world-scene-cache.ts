import type { AtlasCredit, WorldLayerId, WorldScene } from '../domain/world-atlas'

// Biome character is timeless present-day ambience. Year scrubbing must not
// re-transfer those polygons; the client reuses the last viewport's fills.
export const TIMELESS_SCENE_LAYERS: readonly WorldLayerId[] = ['biomes']

const TIMELESS_CREDIT_IDS: Readonly<Partial<Record<WorldLayerId, string>>> = {
  biomes: 'resolve-ecoregions',
}

export function cachedTimelessLayersForSceneRequest({
  enabled,
  hasPreviousScene,
  previousViewKey,
  viewKey,
  requestedLayers,
}: {
  enabled: boolean
  hasPreviousScene: boolean
  previousViewKey: string
  viewKey: string
  requestedLayers: readonly WorldLayerId[]
}): Set<WorldLayerId> {
  if (!enabled || !hasPreviousScene || previousViewKey !== viewKey) return new Set()
  return new Set(TIMELESS_SCENE_LAYERS.filter((layer) => requestedLayers.includes(layer)))
}

export function omitCachedTimelessSceneLayers(
  layers: readonly WorldLayerId[],
  cached: ReadonlySet<WorldLayerId>,
): WorldLayerId[] {
  return layers.filter((layer) => !cached.has(layer))
}

export function restoreCachedTimelessSceneLayers(
  scene: WorldScene,
  previous: WorldScene | null,
  omitted: readonly WorldLayerId[],
): WorldScene {
  if (!previous || omitted.length === 0) return scene
  const layers = { ...scene.layers }
  const counts = { ...scene.counts }
  const credits: AtlasCredit[] = [...scene.credits]
  const creditIds = new Set(credits.map((credit) => credit.id))
  for (const layer of omitted) {
    if (layer === 'biomes') {
      layers.biomes = previous.layers.biomes
      counts.biomes = previous.counts.biomes
    }
    const creditId = TIMELESS_CREDIT_IDS[layer]
    if (!creditId || creditIds.has(creditId)) continue
    const credit = previous.credits.find((entry) => entry.id === creditId)
    if (!credit) continue
    credits.push(credit)
    creditIds.add(creditId)
  }
  return { ...scene, layers, counts, credits }
}
