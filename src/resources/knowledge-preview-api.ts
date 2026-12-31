import { apiUrl } from './api-url.ts'

export interface KnowledgePreviewFact {
  label: string
  value: string
}

export interface KnowledgePreviewSection {
  heading: string
  facts: readonly KnowledgePreviewFact[]
}

export interface KnowledgePreview {
  extract: string
  facts?: readonly KnowledgePreviewFact[]
  language: string
  provider: 'wikipedia' | 'wikidata' | 'pleiades' | 'seshat'
  providerLabel: string
  sections?: readonly KnowledgePreviewSection[]
  title: string
  url: string
}

export interface KnowledgePreviewProblem {
  code: string
  message: string
}

export async function fetchKnowledgePreview(sourceUrl: string, options?: { signal?: AbortSignal }): Promise<KnowledgePreview> {
  const params = new URLSearchParams({ url: sourceUrl })
  const response = await fetch(apiUrl(`/api/previews/source?${params.toString()}`), {
    cache: 'no-store',
    signal: options?.signal,
  })
  if (!response.ok) {
    let problem: KnowledgePreviewProblem = {
      code: `http-${response.status}`,
      message: `This preview could not be loaded (HTTP ${response.status}).`,
    }
    try {
      const payload = await response.json() as { error?: KnowledgePreviewProblem }
      if (payload.error) problem = payload.error
    } catch {
      // Keep the generic message when the server did not return JSON.
    }
    const error = new Error(problem.message) as Error & { problem: KnowledgePreviewProblem }
    error.problem = problem
    throw error
  }
  return await response.json() as KnowledgePreview
}

export function previewProviderLabel(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase()
    if (host.endsWith('wikipedia.org')) return 'Wikipedia'
    if (host === 'www.wikidata.org' || host === 'wikidata.org') return 'Wikidata'
    if (host === 'pleiades.stoa.org') return 'Pleiades'
    if (host === 'seshat-db.com' || host === 'www.seshat-db.com') return 'Seshat'
    return host
  } catch {
    return url
  }
}

// The preview dialog's footer attribution, license in words (mockup 31): every provider
// names itself and its terms the way its own pages do. An unknown host gets the plain
// "From <host>" line — never an invented license.
export function previewAttributionLine(url: string): string {
  const label = previewProviderLabel(url)
  if (label === 'Wikipedia') return 'From Wikipedia, the free encyclopedia — CC BY-SA'
  if (label === 'Wikidata') return 'From Wikidata, the free knowledge base — CC0'
  if (label === 'Pleiades') return 'From Pleiades, a community-built gazetteer of ancient places — CC BY'
  if (label === 'Seshat') return 'From the Seshat Global History Databank'
  return `From ${label}`
}

export function hasKnowledgePreview(url: string): boolean {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    if (host.endsWith('wikipedia.org') && parsed.pathname.startsWith('/wiki/')) return true
    if ((host === 'www.wikidata.org' || host === 'wikidata.org') && /^\/wiki\/Q\d+$/i.test(parsed.pathname)) return true
    if (host === 'pleiades.stoa.org' && /^\/places\/\d+/.test(parsed.pathname)) return true
    if ((host === 'seshat-db.com' || host === 'www.seshat-db.com') && /^\/core\/polity\/[A-Za-z0-9_]+\/?$/.test(parsed.pathname)) return true
    return false
  } catch {
    return false
  }
}
