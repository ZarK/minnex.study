import { useCallback, useEffect, useRef, useState } from 'react'

import type { BackgroundMapCatalog, BackgroundMapPack } from '../domain/background-maps'
import { apiUrl } from './api-url.ts'

export interface BackgroundMapApiProblem { code: string; message: string }

async function jsonRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(path), { cache: 'no-store', ...init })
  if (!response.ok) {
    let problem: BackgroundMapApiProblem = { code: `http-${response.status}`, message: `Request failed with HTTP ${response.status}.` }
    try {
      const payload = await response.json() as { error?: BackgroundMapApiProblem }
      if (payload.error) problem = payload.error
    } catch { /* keep the HTTP problem */ }
    const error = new Error(problem.message) as Error & { problem: BackgroundMapApiProblem }
    error.problem = problem
    throw error
  }
  return await response.json() as T
}

function postJson<T>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  return jsonRequest(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export async function fetchBackgroundMapCatalog(options?: { signal?: AbortSignal }): Promise<BackgroundMapCatalog> {
  const catalog = await jsonRequest<BackgroundMapCatalog>('/api/map-backgrounds/catalog', { signal: options?.signal })
  return {
    ...catalog,
    sources: catalog.sources.map((source) => ({
      ...source,
      tileTemplate: apiUrl(source.tileTemplate),
    })),
  }
}

export function createBackgroundMapPack(input: {
  sourceId: string
  label?: string
  date?: string
  bounds: { west: number; south: number; east: number; north: number }
  minZoom: number
  maxZoom: number
}): Promise<BackgroundMapPack> {
  return postJson('/api/map-backgrounds/packs', input)
}

export function changeBackgroundMapPack(packId: string, action: 'pause' | 'resume' | 'remove'): Promise<BackgroundMapPack | { removed: true; id: string }> {
  return postJson(`/api/map-backgrounds/packs/${encodeURIComponent(packId)}/${action}`)
}

export function useBackgroundMaps(): {
  catalog: BackgroundMapCatalog | null
  loading: boolean
  problem: BackgroundMapApiProblem | null
  refresh: () => void
} {
  const [state, setState] = useState<{ catalog: BackgroundMapCatalog | null; loading: boolean; problem: BackgroundMapApiProblem | null }>({ catalog: null, loading: true, problem: null })
  const nonce = useRef(0)
  const refresh = useCallback(() => {
    const current = ++nonce.current
    fetchBackgroundMapCatalog()
      .then((catalog) => { if (current === nonce.current) setState({ catalog, loading: false, problem: null }) })
      .catch((error: Error & { problem?: BackgroundMapApiProblem }) => {
        if (current === nonce.current) setState((value) => ({ ...value, loading: false, problem: error.problem ?? { code: 'unknown', message: error.message } }))
      })
  }, [])
  useEffect(() => { refresh() }, [refresh])
  useEffect(() => {
    if (!state.catalog?.packs.some((pack) => pack.status === 'queued' || pack.status === 'downloading')) return
    const timer = window.setTimeout(refresh, 1_000)
    return () => window.clearTimeout(timer)
  }, [state.catalog, refresh])
  return { ...state, refresh }
}
