// Checks a live map service (OpenHistoricalMap) from the reader's own browser, which its
// publisher serves even when it turns away requests made by the local server. The server names
// the TileJSON and the sample tiles (live-plan), the browser fetches them, and the server
// validates what came back against the reviewed service contract (browser-check).

import { apiUrl } from './api-url.ts'

interface LivePlan {
  tileJsonUrl: string
  tileChecks: readonly { zoom: number; x: number; y: number; scale: string }[]
}

// The resource's state after the check, or null when the browser could not reach the service
// (offline, or blocked), so the caller can fall back to the server's own check.
export async function checkLiveServiceInBrowser(resourceId: string): Promise<unknown | null> {
  const base = `/api/resources/${encodeURIComponent(resourceId)}`
  let metadata: { tiles?: unknown }
  let tileChecks: unknown[]
  try {
    const planResponse = await fetch(apiUrl(`${base}/live-plan`))
    if (!planResponse.ok) return null
    const plan = await planResponse.json() as LivePlan
    const tileJson = await fetch(plan.tileJsonUrl, { headers: { accept: 'application/json' } })
    if (!tileJson.ok) return null
    metadata = await tileJson.json() as { tiles?: unknown }
    const template = Array.isArray(metadata.tiles) ? metadata.tiles.find((tile): tile is string => typeof tile === 'string') : undefined
    if (!template) return null
    tileChecks = await Promise.all(plan.tileChecks.map(async (sample) => {
      const url = template.replace('{z}', String(sample.zoom)).replace('{x}', String(sample.x)).replace('{y}', String(sample.y))
      const tile = await fetch(url)
      const bytes = tile.ok ? (await tile.arrayBuffer()).byteLength : 0
      return { ...sample, ok: tile.ok, status: tile.status, contentType: tile.headers.get('content-type') ?? '', contentLength: bytes, url }
    }))
  } catch {
    return null
  }
  const answer = await fetch(apiUrl(`${base}/browser-check`), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ metadata, tileChecks }),
  })
  return answer.ok ? answer.json() : null
}
