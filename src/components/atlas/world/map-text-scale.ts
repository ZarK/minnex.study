// The map's own lettering at the reader's text size. The canvas draws its labels in pixels, so
// the root font size that scales the rest of the interface never reaches them; this is the one
// place that carries the same factor (layout/text-scale.ts) to every label: realms, cities,
// places, rivers, seas and journeys. Only what is lettered inside a drawn shape keeps its size,
// since the shape does: a journey disc's number and the "+n" in its pill. Layer definitions
// keep their sizes as written. The factor
// is applied as each symbol layer is added (so its first tiles are already laid out at the
// right size), to the layers the style arrived with, and again to all of them whenever the
// reader changes the size. MapLibre's own controls are HTML and keep their own sizes.
//
// scaleTextSize is kept dependency-free so tests can import it under Node's type stripping.

import type { AddLayerObject, Map as MapLibreMap, SymbolLayerSpecification } from 'maplibre-gl'

// MapLibre's size for a label whose layer gives none.
const DEFAULT_TEXT_SIZE = 16

const FITTED_LABEL_LAYERS: ReadonlySet<string> = new Set(['journey-marker-labels', 'journey-marker-badges'])

function scaleOutput(value: unknown, factor: number): unknown {
  return typeof value === 'number' ? value * factor : ['*', value, factor]
}

// A layer's `text-size` at `factor` times its written size. A zoom curve (interpolate or step)
// scales each of its sizes, because MapLibre only accepts `zoom` as the input of a top-level
// curve; any other expression is multiplied as a whole. The normal size returns the value as
// written, so going back to 100% restores every layer exactly.
export function scaleTextSize(value: unknown, factor: number): unknown {
  if (factor === 1) return value
  if (value === undefined || value === null) return DEFAULT_TEXT_SIZE * factor
  if (typeof value === 'number') return value * factor
  if (Array.isArray(value)) {
    const [operator] = value
    // ['interpolate', curve, input, stop, size, stop, size, ...]
    if (typeof operator === 'string' && operator.startsWith('interpolate')) {
      return value.map((part, index) => (index >= 4 && index % 2 === 0 ? scaleOutput(part, factor) : part))
    }
    // ['step', input, size, stop, size, stop, size, ...]
    if (operator === 'step') {
      return value.map((part, index) => (index === 2 || (index >= 4 && index % 2 === 0) ? scaleOutput(part, factor) : part))
    }
    return ['*', value, factor]
  }
  // A legacy function: { stops: [[zoom, size], ...] }.
  if (typeof value === 'object' && Array.isArray((value as { stops?: unknown }).stops)) {
    const legacy = value as { stops: unknown[] }
    return {
      ...legacy,
      stops: legacy.stops.map((stop) => (Array.isArray(stop) && typeof stop[1] === 'number' ? [stop[0], stop[1] * factor] : stop)),
    }
  }
  return value
}

function isLabelLayer(layer: AddLayerObject): layer is SymbolLayerSpecification {
  return layer.type === 'symbol' && !FITTED_LABEL_LAYERS.has(layer.id) && (layer as SymbolLayerSpecification).layout?.['text-field'] !== undefined
}

// Keeps `map`'s labels at the factor `readScale` reports, now and whenever `subscribe` calls
// back. Returns the function that stops it (the map keeps the sizes it has by then).
export function installMapTextScale(map: MapLibreMap, readScale: () => number, subscribe: (listener: () => void) => () => void): () => void {
  let factor = readScale()
  // Each labelled layer's size as written, by layer id.
  const written = new Map<string, unknown>()
  const addLayer = map.addLayer
  const setLayoutProperty = map.setLayoutProperty

  const applyTo = (layerId: string) => {
    if (!written.has(layerId)) return
    const next = scaleTextSize(written.get(layerId), factor)
    setLayoutProperty.call(map, layerId, 'text-size', next)
  }

  // The layers the style arrived with, read as written before anything is scaled.
  const readStyleLayers = () => {
    written.clear()
    for (const layerId of map.getLayersOrder()) {
      const layer = map.getLayer(layerId)
      if (layer?.type !== 'symbol' || FITTED_LABEL_LAYERS.has(layerId) || map.getLayoutProperty(layerId, 'text-field') === undefined) continue
      written.set(layerId, map.getLayoutProperty(layerId, 'text-size'))
      applyTo(layerId)
    }
  }

  map.addLayer = function addScaledLayer(layer, beforeId) {
    if (!isLabelLayer(layer)) return addLayer.call(map, layer, beforeId)
    written.set(layer.id, layer.layout?.['text-size'])
    const scaled = factor === 1 ? layer : { ...layer, layout: { ...layer.layout, 'text-size': scaleTextSize(layer.layout?.['text-size'], factor) } }
    return addLayer.call(map, scaled as SymbolLayerSpecification, beforeId)
  }
  // A later change to a label's size is taken as its new written size.
  map.setLayoutProperty = function setScaledLayoutProperty(layerId, name, value, options) {
    if (name !== 'text-size' || !written.has(layerId)) return setLayoutProperty.call(map, layerId, name, value, options)
    written.set(layerId, value)
    return setLayoutProperty.call(map, layerId, name, scaleTextSize(value, factor), options)
  }

  if (map.isStyleLoaded()) readStyleLayers()
  map.on('style.load', readStyleLayers)
  const unsubscribe = subscribe(() => {
    const next = readScale()
    if (next === factor) return
    factor = next
    for (const layerId of written.keys()) {
      if (map.getLayer(layerId)) applyTo(layerId)
      else written.delete(layerId)
    }
  })

  return () => {
    unsubscribe()
    map.off('style.load', readStyleLayers)
    map.addLayer = addLayer
    map.setLayoutProperty = setLayoutProperty
  }
}
