// The illustration a city's card shows for the year, from the installed city and settlement art
// pack. It is an optional extra: the card is whole without it, and a city the pack has no
// reviewed style for, a missing pack, or a failed read all simply mean no illustration.

import { useEffect, useState } from 'react'

import { readSettlementPortraitAnswer, settlementPortraitUrl, type SettlementPortrait } from '../../../../resources/world-settlement-art'

// Answers already read this session from the installed pack, by city and year (null: no
// illustration). A failed read is not kept, so a later visit asks again.
const answers = new Map<string, SettlementPortrait | null>()
const ANSWER_LIMIT = 96

export interface SettlementPortraitState {
  portrait: SettlementPortrait | null
  loading: boolean
}

export function useSettlementPortrait(featureId: string | null, year: number): SettlementPortraitState {
  const key = featureId ? `${featureId}|${year}` : null
  const known = key && answers.has(key) ? answers.get(key) ?? null : null
  const [state, setState] = useState<{ key: string | null; portrait: SettlementPortrait | null; loading: boolean }>({
    key,
    portrait: known,
    loading: Boolean(key && !answers.has(key)),
  })
  useEffect(() => {
    if (!key || !featureId) {
      setState({ key, portrait: null, loading: false })
      return
    }
    if (answers.has(key)) {
      setState({ key, portrait: answers.get(key) ?? null, loading: false })
      return
    }
    const controller = new AbortController()
    setState({ key, portrait: null, loading: true })
    fetch(settlementPortraitUrl(featureId, year), { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const answer = readSettlementPortraitAnswer(await response.json())
        if (!answer) throw new Error('The illustration answer was malformed.')
        // Without the pack nothing is kept, so adding it from the Library shows art at once.
        if (answer.available) {
          if (answers.size >= ANSWER_LIMIT) answers.delete(answers.keys().next().value as string)
          answers.set(key, answer.portrait)
        }
        setState({ key, portrait: answer.portrait, loading: false })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ key, portrait: null, loading: false })
      })
    return () => controller.abort()
  }, [key, featureId, year])
  // A new city or year never shows the previous one's illustration while its own loads.
  return state.key === key ? { portrait: state.portrait, loading: state.loading } : { portrait: known, loading: Boolean(key && !answers.has(key)) }
}
