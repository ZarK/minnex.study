// Multi-corpus companion to useReferenceAnchors (src/resources/anchors-api.ts). Study List and
// search surfaces can hold rows from more than one corpus at once (a mixed Study List, a search
// across the whole library), and the anchors endpoint is strictly per-corpus — so this hook
// groups the requested rows by corpus, batches each group through fetchReferenceAnchors, and
// merges the results into one address-keyed map. Canonical addresses are globally unique (every
// one is prefixed `{corpus}:{scheme}:`), so keying the merged map by address alone can never
// collide across corpora. Same progressive contract as the single-corpus hook: rows render
// immediately, the map gains entries as batches land, and an address ABSENT from the map is
// still loading (or failed) while one PRESENT with placeCount 0 is known to be unanchored.

import { useEffect, useMemo, useRef, useState } from 'react'

import type { ReferenceAnchor } from '../../domain/anchors'
import type { Address } from '../../domain/corpus'
import { fetchReferenceAnchors, type AnchorsApiProblem } from '../../resources/anchors-api'

// One row's identity for anchor lookup: which corpus to ask, and the canonical start address.
export interface AnchorSource {
  address: Address
  corpusId: string
}

// Matches the single-corpus hook's batch size (and stays far inside the server's 200-address
// cap — see src/resources/anchors-api.ts for the full reasoning).
const ANCHOR_BATCH_SIZE = 80

// Separator inside cache keys and the content key; it can never occur in a corpus id or a
// canonical address (both are printable identifier strings).
const KEY_SEPARATOR = '\u0000'

export interface UseAnchorsByCorpusResult {
  anchors: ReadonlyMap<Address, ReferenceAnchor>
  loading: boolean
  problem: AnchorsApiProblem | null
}

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'AbortError')
}

function toProblem(error: unknown): AnchorsApiProblem {
  const withProblem = error as Error & { problem?: AnchorsApiProblem }
  return withProblem.problem ?? { code: 'unknown', message: error instanceof Error ? error.message : String(error) }
}

// Progressive per-row anchors for a list whose rows may span corpora. Caches per
// corpus+address for the hook instance's lifetime (revisiting rows never refetches), and is
// content-keyed: a newly allocated but identical `sources` array does not refetch.
export function useAnchorsByCorpus(sources: readonly AnchorSource[]): UseAnchorsByCorpusResult {
  const cache = useRef(new Map<string, ReferenceAnchor>())
  const pending = useRef(new Set<string>())
  const abort = useRef<AbortController | null>(null)
  const mounted = useRef(true)
  const [resolvedCount, setResolvedCount] = useState(0)
  const [inFlight, setInFlight] = useState(0)
  const [problem, setProblem] = useState<AnchorsApiProblem | null>(null)

  const sourcesKey = sources.map((source) => `${source.corpusId}${KEY_SEPARATOR}${source.address}`).join('\n')

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      abort.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (sourcesKey === '') return
    const missingByCorpus = new Map<string, Address[]>()
    for (const line of sourcesKey.split('\n')) {
      const separator = line.indexOf(KEY_SEPARATOR)
      const corpusId = line.slice(0, separator)
      const address = line.slice(separator + 1)
      if (!corpusId || !address || cache.current.has(line) || pending.current.has(line)) continue
      pending.current.add(line)
      const group = missingByCorpus.get(corpusId) ?? []
      group.push(address)
      missingByCorpus.set(corpusId, group)
    }
    if (missingByCorpus.size === 0) return
    if (!abort.current || abort.current.signal.aborted) abort.current = new AbortController()
    const controller = abort.current
    const batches: { addresses: Address[]; corpusId: string }[] = []
    for (const [corpusId, addresses] of missingByCorpus) {
      for (let start = 0; start < addresses.length; start += ANCHOR_BATCH_SIZE) {
        batches.push({ corpusId, addresses: addresses.slice(start, start + ANCHOR_BATCH_SIZE) })
      }
    }
    setInFlight((count) => count + batches.length)
    for (const batch of batches) {
      fetchReferenceAnchors(batch.corpusId, batch.addresses, { signal: controller.signal })
        .then((anchors) => {
          for (const anchor of anchors) cache.current.set(`${batch.corpusId}${KEY_SEPARATOR}${anchor.address}`, anchor)
          for (const address of batch.addresses) pending.current.delete(`${batch.corpusId}${KEY_SEPARATOR}${address}`)
          if (!mounted.current) return
          setInFlight((count) => count - 1)
          setResolvedCount((count) => count + anchors.length)
        })
        .catch((error) => {
          for (const address of batch.addresses) pending.current.delete(`${batch.corpusId}${KEY_SEPARATOR}${address}`)
          if (!mounted.current) return
          setInFlight((count) => count - 1)
          if (!isAbortError(error)) setProblem(toProblem(error))
        })
    }
  }, [sourcesKey])

  return useMemo(() => {
    const anchors = new Map<Address, ReferenceAnchor>()
    if (sourcesKey !== '') {
      for (const line of sourcesKey.split('\n')) {
        const anchor = cache.current.get(line)
        if (anchor) anchors.set(line.slice(line.indexOf(KEY_SEPARATOR) + 1), anchor)
      }
    }
    return { anchors, loading: inFlight > 0, problem }
    // resolvedCount is the cache-content signal: the memo must rebuild when a batch lands even
    // though the cache ref itself is stable.
  }, [sourcesKey, resolvedCount, inFlight, problem])
}
