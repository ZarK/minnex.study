import { apiUrl } from './api-url.ts'

export interface WikipediaPreview {
  extract: string
  language: string
  title: string
  url: string
}

export interface WikipediaPreviewProblem {
  code: string
  message: string
}

export async function fetchWikipediaPreview(articleUrl: string, options?: { signal?: AbortSignal }): Promise<WikipediaPreview> {
  const params = new URLSearchParams({ url: articleUrl })
  const response = await fetch(apiUrl(`/api/previews/wikipedia?${params.toString()}`), {
    cache: 'no-store',
    signal: options?.signal,
  })
  if (!response.ok) {
    let problem: WikipediaPreviewProblem = {
      code: `http-${response.status}`,
      message: `The Wikipedia preview could not be loaded (HTTP ${response.status}).`,
    }
    try {
      const payload = await response.json() as { error?: WikipediaPreviewProblem }
      if (payload.error) problem = payload.error
    } catch {
      // Keep the friendly generic message when the server did not return JSON.
    }
    const error = new Error(problem.message) as Error & { problem: WikipediaPreviewProblem }
    error.problem = problem
    throw error
  }
  return await response.json() as WikipediaPreview
}
