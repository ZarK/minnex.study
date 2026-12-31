import { useState } from 'react'

import type { BackgroundMapSource } from '../../../domain/background-maps'
import { WorldMap, type WorldMapCamera, type WorldMapProperties } from './WorldMap'

export interface WorldMapCompareProperties extends Omit<WorldMapProperties, 'foundation' | 'onCameraFrame' | 'passive' | 'syncCamera'> {
  primaryFoundation: BackgroundMapSource | null
  comparison: null | {
    source: BackgroundMapSource
    mode: 'crossfade' | 'swipe'
    position: number
  }
}

// A second MapLibre canvas exists only while comparison is explicitly enabled. It is passive,
// hidden from assistive technology, and continuously follows the primary camera; clipping the
// entire canvas gives swipe mode a real spatial boundary without distorting either raster.
export function WorldMapCompare({ comparison, initialCamera, primaryFoundation, className, ...properties }: WorldMapCompareProperties) {
  const [cameraFrame, setCameraFrame] = useState<WorldMapCamera>(initialCamera)
  const position = Math.min(1, Math.max(0, comparison?.position ?? 0.5))
  return (
    <div className={className ? `relative min-h-0 ${className}` : 'relative min-h-0'}>
      <WorldMap
        {...properties}
        className="h-full"
        initialCamera={initialCamera}
        foundation={primaryFoundation}
        onCameraFrame={setCameraFrame}
      />
      {comparison ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
          style={comparison.mode === 'crossfade'
            ? { opacity: position }
            : { clipPath: `inset(0 ${(1 - position) * 100}% 0 0)` }}
        >
          <WorldMap
            {...properties}
            className="h-full"
            initialCamera={initialCamera}
            foundation={comparison.source}
            terrain={null}
            environmentLayers={[]}
            scene={null}
            prefetchYears={undefined}
            ohm={{ enabled: false, tileTemplate: null, attribution: null }}
            journey={null}
            highlightPlace={null}
            contextPlaces={[]}
            cameraRequest={null}
            onControls={undefined}
            onVisibleLiveFeatures={undefined}
            onDrawnMarks={undefined}
            onViewportChange={() => undefined}
            onMapArtMeta={undefined}
            onPhysicalCredit={undefined}
            passive
            syncCamera={cameraFrame}
          />
        </div>
      ) : null}
      {comparison?.mode === 'swipe' ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 w-px bg-white/90 shadow-[0_0_0_1px_rgba(7,16,19,.65),0_0_12px_rgba(7,16,19,.5)]"
          style={{ left: `${position * 100}%` }}
        />
      ) : null}
    </div>
  )
}
