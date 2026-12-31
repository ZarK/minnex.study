import { useCallback, useEffect, useState } from 'react'

import type {
  AddressResolution,
  Alignment,
  BookSetting,
  Corpus,
  CorpusTableOfContents,
  Passage,
} from '../domain/corpus'
import { apiUrl } from './api-url.ts'

export interface CorpusApiProblem {
  code: string
  message: string
}

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(apiUrl(path), { cache: 'no-store' })
  if (!response.ok) {
    let problem: CorpusApiProblem = { code: `http-${response.status}`, message: `Request failed with HTTP ${response.status}.` }
    try {
      const payload = await response.json() as { error?: CorpusApiProblem }
      if (payload.error) problem = payload.error
    } catch {
      // Non-JSON error body; keep the generic problem.
    }
    const error = new Error(problem.message) as Error & { problem: CorpusApiProblem }
    error.problem = problem
    throw error
  }
  return await response.json() as T
}

export function listCorpora(): Promise<{ corpora: readonly Corpus[] }> {
  return getJson('/api/corpora')
}

export function fetchTableOfContents(corpusId: string, editionId: string): Promise<CorpusTableOfContents> {
  return getJson(`/api/corpora/${encodeURIComponent(corpusId)}/editions/${encodeURIComponent(editionId)}/toc`)
}

export function fetchPassage(
  corpusId: string,
  editions: readonly string[],
  address: string,
  options?: { range?: string; expand?: 'container' },
): Promise<Passage> {
  const params = new URLSearchParams({ editions: editions.join(','), address })
  if (options?.range) params.set('range', options.range)
  if (options?.expand) params.set('expand', options.expand)
  return getJson(`/api/corpora/${encodeURIComponent(corpusId)}/passage?${params.toString()}`)
}

export function fetchAlignment(corpusId: string, base: string, targets: readonly string[], address: string): Promise<{ base: string; links: readonly Alignment[] }> {
  const params = new URLSearchParams({ base, targets: targets.join(','), address })
  return getJson(`/api/corpora/${encodeURIComponent(corpusId)}/alignment?${params.toString()}`)
}

// The period a book is set in, from its installed edition's own metadata; null when the edition
// gives none.
export function fetchBookSetting(corpusId: string, workId: string): Promise<{ corpusId: string; setting: BookSetting | null }> {
  const params = new URLSearchParams({ work: workId })
  return getJson(`/api/corpora/${encodeURIComponent(corpusId)}/setting?${params.toString()}`)
}

export function resolveAddress(corpusId: string, query: string, workId: string = corpusId): Promise<AddressResolution> {
  const params = new URLSearchParams({ query, work: workId })
  return getJson(`/api/corpora/${encodeURIComponent(corpusId)}/resolve?${params.toString()}`)
}

export interface CorporaState {
  corpora: readonly Corpus[]
  loading: boolean
  problem: CorpusApiProblem | null
  online: boolean
  reload: () => Promise<void>
}

export function useCorpora(): CorporaState {
  const [corpora, setCorpora] = useState<readonly Corpus[]>([])
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<CorpusApiProblem | null>(null)
  const [online, setOnline] = useState(() => navigator.onLine)

  const reload = useCallback(async () => {
    try {
      const payload = await listCorpora()
      setCorpora(payload.corpora)
      setProblem(null)
    } catch (error) {
      setProblem((error as Error & { problem?: CorpusApiProblem }).problem ?? { code: 'unknown', message: String(error) })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void reload() }, [reload])

  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])

  return { corpora, loading, problem, online, reload }
}
