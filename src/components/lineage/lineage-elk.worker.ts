// Web Worker executing ELK Sugiyama layered layout off the main thread so large family graphs
// stay responsive at 60fps. Exposes handleElkWorkerRequest for direct testing in Node.

import { layoutGraphWithElk, type LayoutPreset } from '../../domain/lineage-elk.ts'
import type { PlacedGraph, TreeRecord } from '../../domain/lineage-graph.ts'

export interface ElkWorkerRequest {
  requestId: number
  records: readonly TreeRecord[]
  preset: LayoutPreset
  expandedRails: readonly string[]
}

export interface ElkWorkerResponse {
  requestId: number
  placed?: PlacedGraph
  error?: string
}

export async function handleElkWorkerRequest(request: ElkWorkerRequest): Promise<ElkWorkerResponse> {
  try {
    const map = new Map<string, TreeRecord>(request.records.map((record) => [record.id, record]))
    const expandedRails = request.expandedRails.length > 0 ? new Set(request.expandedRails) : undefined
    const placed = await layoutGraphWithElk(map, { preset: request.preset, expandedRails })
    return { requestId: request.requestId, placed }
  } catch (error) {
    return {
      requestId: request.requestId,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

interface WorkerGlobalLike {
  postMessage: (message: ElkWorkerResponse) => void
  addEventListener: (type: 'message', listener: (event: MessageEvent<ElkWorkerRequest>) => void) => void
}

const isWorkerRuntime =
  typeof self !== 'undefined' &&
  typeof (self as unknown as { postMessage?: unknown }).postMessage === 'function' &&
  typeof (self as unknown as { addEventListener?: unknown }).addEventListener === 'function' &&
  typeof document === 'undefined'

if (isWorkerRuntime) {
  const scope = self as unknown as WorkerGlobalLike
  let latestRequestId = 0
  scope.addEventListener('message', (event) => {
    const request = event.data
    if (!request || typeof request.requestId !== 'number') return
    latestRequestId = Math.max(latestRequestId, request.requestId)
    void handleElkWorkerRequest(request).then((response) => {
      if (response.requestId !== latestRequestId) return
      scope.postMessage(response)
    })
  })
}
