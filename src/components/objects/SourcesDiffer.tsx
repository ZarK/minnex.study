import { useCallback, useEffect, useState, type ReactNode } from 'react'

import { clearGraphPreference, fetchGraphClaims, fetchGraphPreferences, putGraphPreference } from '../../resources/graph-api'
import { showToast } from '../layout/toast-channel'
import { Badge, Button } from '../primitives'
import { DetailGroup } from './ObjectCard'
import { readingInUse, savedChoiceFor, type SavedChoice } from './object-card-model'

// One reading a source gives where sources disagree: another identification of a place,
// another record for a person.
export interface DifferingReading {
  key: string
  label: string
  detail?: ReactNode
  // The note saved with the reader's choice. The same note finds that saved choice again, so
  // choosing a reading twice never saves it twice (and matches choices made in earlier
  // versions of the atlas and connections views, which used the same words).
  choiceNote: string
  // Saves this reading as a choice the reader can prefer and answers its id.
  record: () => Promise<{ id: string }>
}

export interface SourcesDifferProperties {
  // What the card shows when the reader has made no choice.
  defaultReading: { label: string; detail?: ReactNode }
  readings: readonly DifferingReading[]
  // The record the choice is kept for (a place id, a person's id).
  targetId: string
}

interface SavedChoices {
  claims: readonly SavedChoice[]
  preferredId: string | null
}

// "Sources differ · Use this": when the sources on this device disagree, every reading is
// listed and the reader can choose which one to use. A choice is kept on this device, never
// deletes the others, and can always be switched back (the toast offers Undo).
export function SourcesDiffer({ defaultReading, readings, targetId }: SourcesDifferProperties) {
  const [saved, setSaved] = useState<SavedChoices | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const load = useCallback(async (): Promise<SavedChoices> => {
    const [claims, preferences] = await Promise.all([fetchGraphClaims(), fetchGraphPreferences()])
    const next: SavedChoices = {
      claims: claims.claims.map((claim) => ({ id: claim.id, targetId: claim.targetId, sourceNote: claim.sourceNote })),
      preferredId: preferences.preferences[targetId]?.preferredClaimId ?? null,
    }
    setSaved(next)
    setLoadFailed(false)
    return next
  }, [targetId])

  useEffect(() => {
    load().catch(() => setLoadFailed(true))
  }, [load])

  if (readings.length === 0) return null

  const inUseKey = saved ? readingInUse({ preferredId: saved.preferredId, choices: saved.claims, readings, targetId }) : null

  const restore = async (previousId: string | null) => {
    try {
      if (previousId) await putGraphPreference(targetId, previousId)
      else await clearGraphPreference(targetId)
      await load()
    } catch {
      showToast({ message: 'Your earlier choice could not be restored. Try again.', tone: 'warning' })
    }
  }

  const use = async (key: string) => {
    if (!saved) return
    const previousId = saved.preferredId
    setBusyKey(key)
    setProblem(null)
    try {
      let label = defaultReading.label
      if (key === 'default') {
        await clearGraphPreference(targetId)
      } else {
        const reading = readings.find((candidate) => candidate.key === key)
        if (!reading) return
        label = reading.label
        const existing = savedChoiceFor(saved.claims, targetId, reading.choiceNote)
        const choiceId = existing?.id ?? (await reading.record()).id
        await putGraphPreference(targetId, choiceId)
      }
      await load()
      showToast({ message: `Using ${label}`, action: { label: 'Undo', onAct: () => { void restore(previousId) } } })
    } catch {
      setProblem('Saving your choice failed. Try again.')
    } finally {
      setBusyKey(null)
    }
  }

  const row = (key: string, label: string, detail: ReactNode | undefined) => {
    const inUse = inUseKey === key
    return (
      <li key={key} className="flex min-w-0 items-start justify-between gap-3 rounded-lg bg-study-ink/2 p-3 inset-ring inset-ring-study-ink/8">
        <div className="grid min-w-0 gap-0.5">
          <p className="text-style-body text-pretty break-words text-study-ink">{label}</p>
          {detail ? <div className="text-style-meta text-pretty">{detail}</div> : null}
        </div>
        {inUse ? (
          <Badge tone="success" className="shrink-0">In use</Badge>
        ) : (
          <Button
            tone="ghost"
            size="compact"
            className="shrink-0"
            aria-label={`Use ${label}`}
            disabled={!saved || busyKey !== null}
            onClick={() => { void use(key) }}
          >
            {busyKey === key ? 'Saving…' : 'Use this'}
          </Button>
        )}
      </li>
    )
  }

  return (
    <DetailGroup heading="Sources differ">
      <ul role="list" className="grid min-w-0 gap-2">
        {row('default', defaultReading.label, defaultReading.detail)}
        {readings.map((reading) => row(reading.key, reading.label, reading.detail))}
      </ul>
      {loadFailed ? (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          <p className="text-style-body text-pretty text-study-danger-text">Your earlier choices could not be read.</p>
          <Button tone="ghost" size="compact" onClick={() => { load().catch(() => setLoadFailed(true)) }}>Try again</Button>
        </div>
      ) : null}
      {problem ? <p role="alert" className="text-style-body text-pretty text-study-danger-text">{problem}</p> : null}
    </DetailGroup>
  )
}
