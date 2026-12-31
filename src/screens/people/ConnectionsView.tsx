import { useEffect, useMemo, useRef, useState } from 'react'

import type { GraphScope } from '../../domain/graph'
import { EDGE_CLASS_LABELS } from '../../components/graph/relationship-style'
import { ApplicationShell, WorkspaceHeader } from '../../components/layout'
import { useShell } from '../../components/layout/shell-context'
import { mergeClassNames } from '../../components/merge-class-names'
import { EntityObjectPanel } from '../../components/objects/EntityObjectPanel'
import { entityNameFromId } from '../../components/objects/object-card-model'
import { useBookLabel } from '../../components/objects/use-entity-object'
import { Button, SegmentedControl, Toggle } from '../../components/primitives'
import { fetchGraphNode, type GraphApiProblem } from '../../resources/graph-api'
import { serializeAppRoute, withoutOrigin } from '../app-routes'
import { readViewState, writeViewState } from '../view-state'
import type { WorkspaceProperties } from '../workspace-contract'
import { ConnectionsDiagram } from './ConnectionsDiagram'
import { ConnectionsList } from './ConnectionsList'
import {
  DIAGRAM_LIMIT,
  connectionsOf,
  countLine,
  defaultIncludeMentioned,
  displayName,
  filterConnections,
  mentionedOnlyCount,
} from './connections-model'
import { FilterChips } from './FilterChips'
import { usePeopleNoteTargets } from './people-note-targets'
import { possessive, presentKindFilters, KIND_FILTER_LABELS, type KindFilter } from './people-directory'

type ConnectionsMode = 'diagram' | 'list'

// How the reader set up the view. It belongs to the history entry (Back restores it) and is
// carried into the next entry (centring on someone keeps the List, the kind, the toggle).
interface ConnectionsSettings {
  mode: ConnectionsMode
  kind: KindFilter | null
  // null: the default for the person at the centre (see defaultIncludeMentioned).
  includeMentioned: boolean | null
}

const SETTINGS_KEY = 'people.connections'
const DEFAULT_SETTINGS: ConnectionsSettings = { mode: 'diagram', kind: null, includeMentioned: null }
const MODE_OPTIONS: readonly { label: string; value: ConnectionsMode }[] = [
  { label: 'Diagram', value: 'diagram' },
  { label: 'List', value: 'list' },
]

function readSettings(): ConnectionsSettings | null {
  const saved = readViewState<Partial<ConnectionsSettings>>(SETTINGS_KEY)
  if (!saved || typeof saved !== 'object') return null
  return {
    mode: saved.mode === 'list' ? 'list' : 'diagram',
    kind: saved.kind === 'person' || saved.kind === 'place' || saved.kind === 'group' || saved.kind === 'other' ? saved.kind : null,
    includeMentioned: typeof saved.includeMentioned === 'boolean' ? saved.includeMentioned : null,
  }
}

type FocusScopeState =
  | { status: 'loading' }
  | { status: 'error'; problem: GraphApiProblem }
  | { status: 'ready'; scope: GraphScope }

// Phones (below the `sm` breakpoint) show the diagram first and its settings after it.
const PHONE_QUERY = '(max-width: 39.99rem)'

function usePhoneWidth(): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches)
  useEffect(() => {
    const media = window.matchMedia(PHONE_QUERY)
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return matches
}

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'AbortError')
}

// The person or place with everyone it is linked with. `attempt` asks again after a failure.
function useFocusScope(entityId: string, attempt: number): FocusScopeState {
  const [state, setState] = useState<{ key: string; value: FocusScopeState }>({ key: '', value: { status: 'loading' } })
  const key = `${entityId}|${attempt}`
  useEffect(() => {
    const controller = new AbortController()
    fetchGraphNode(entityId, 1, { signal: controller.signal })
      .then((scope) => setState({ key, value: { status: 'ready', scope } }))
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
        const problem = (error as Error & { problem?: GraphApiProblem }).problem ?? { code: 'unknown', message: error instanceof Error ? error.message : String(error) }
        setState({ key, value: { status: 'error', problem } })
      })
    return () => controller.abort()
  }, [entityId, key])
  // An answer for a previous person never shows under the next one's name.
  return state.key === key ? state.value : { status: 'loading' }
}

export interface ConnectionsViewProperties extends WorkspaceProperties {
  entityId: string
}

// #/people/<id>/connections: everyone a person, group, or place is linked with, as a diagram of
// the twelve closest around them or as a sortable List of all. Choosing a name opens its
// compact card in the right panel (`sel=` in the route), with "Center on <name>" to move the
// view onto them and "Open page" for their own page.
export function ConnectionsView({ entityId, onNavigate, route }: ConnectionsViewProperties) {
  const shell = useShell()
  const [attempt, setAttempt] = useState(0)
  const state = useFocusScope(entityId, attempt)
  const phone = usePhoneWidth()
  const [settings, setSettings] = useState<ConnectionsSettings>(() => readSettings() ?? DEFAULT_SETTINGS)
  const settingsReference = useRef(settings)
  settingsReference.current = settings

  // Each history entry keeps its own settings: an entry reached by Back or Forward brings its
  // own back; a new entry starts with the ones in use.
  const routeKey = serializeAppRoute(withoutOrigin(route))
  useEffect(() => {
    const saved = readSettings()
    if (saved) setSettings(saved)
    else writeViewState(SETTINGS_KEY, settingsReference.current)
  }, [routeKey])

  const updateSettings = (next: Partial<ConnectionsSettings>) => {
    const merged = { ...settingsReference.current, ...next }
    settingsReference.current = merged
    setSettings(merged)
    writeViewState(SETTINGS_KEY, merged)
  }

  const scope = state.status === 'ready' ? state.scope : null
  const focus = scope?.nodes.find((node) => node.id === entityId) ?? null
  const focusName = focus ? displayName(focus) : null
  const all = useMemo(() => (scope && focus ? connectionsOf(scope, entityId) : []), [scope, focus, entityId])
  const includeMentioned = settings.includeMentioned ?? defaultIncludeMentioned(all)
  const kindFilters = useMemo(() => presentKindFilters(all.map((connection) => connection.kind)), [all])
  // A kind chosen for someone else that this person has none of shows everyone instead.
  const kind = settings.kind && kindFilters.includes(settings.kind) ? settings.kind : null
  const shown = useMemo(() => filterConnections(all, { kind, includeMentioned }), [all, kind, includeMentioned])
  const mentionedHidden = includeMentioned ? 0 : mentionedOnlyCount(all, kind)
  const anyMentionedOnly = mentionedOnlyCount(all, null) > 0
  const partial = scope?.truncated === true
  const line = countLine({ mode: settings.mode, shown: Math.min(shown.length, DIAGRAM_LIMIT), total: shown.length, mentionedHidden, partial })

  const title = focusName ? `${possessive(focusName)} connections` : 'Connections'

  // The entry's human label, for the way back from anything opened here.
  const titled = useRef<string | null>(null)
  useEffect(() => {
    if (!focusName) return
    const key = `${routeKey}|${title}`
    if (titled.current === key) return
    titled.current = key
    onNavigate(route, { mode: 'replace', title })
    // Keyed on the entry and its title; the route object itself changes identity every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey, title, focusName])

  const selectedId = route.selection ?? null
  const select = (id: string) => {
    if (id === selectedId) return
    onNavigate({ ...route, selection: id }, { mode: 'push', title })
  }
  const closeSelection = () => onNavigate({ ...route, selection: undefined }, { mode: 'push', title })
  // Centring is a new view of someone else, with this one as its way back.
  const centerOn = (id: string) => shell.openRoute({ view: 'people', entityId: id, peopleView: 'connections' })
  const selectedName = selectedId
    ? (selectedId === entityId && focusName ? focusName : all.find((connection) => connection.id === selectedId)?.name ?? entityNameFromId(selectedId))
    : null

  const bookLabel = useBookLabel(focus?.workId ?? focus?.corpusId ?? null)
  const selectedConnection = selectedId ? all.find((connection) => connection.id === selectedId) : undefined
  usePeopleNoteTargets([
    ...(focus && focusName ? [{ id: focus.id, name: focusName, kind: focus.kind, bookLabel, selected: selectedId === focus.id }] : []),
    ...(selectedConnection ? [{ id: selectedConnection.id, name: selectedConnection.name, kind: selectedConnection.kind, bookLabel, selected: true }] : []),
  ])

  const inspector = selectedId ? (
    <EntityObjectPanel
      key={selectedId}
      entityId={selectedId}
      variant="compact"
      onCenter={selectedId !== entityId ? () => centerOn(selectedId) : undefined}
    />
  ) : null

  const modeSwitch = focus && all.length > 0 ? (
    <SegmentedControl label="Show as" value={settings.mode} onChange={(mode) => updateSettings({ mode })} options={MODE_OPTIONS} />
  ) : null
  // On a phone the Diagram | List switch sits with the other settings, under the diagram.
  const header = <WorkspaceHeader title={title} actions={phone ? undefined : modeSwitch ?? undefined} />

  let body
  if (state.status === 'loading') {
    body = <p role="status" className="py-16 text-center text-style-body text-study-muted">Loading connections…</p>
  } else if (state.status === 'error') {
    body = (
      <div role="alert" className="grid justify-items-center gap-3 py-16 text-center">
        <p className="max-w-md text-style-body text-pretty text-study-text">These connections could not be loaded just now.</p>
        <Button tone="secondary" onClick={() => setAttempt((value) => value + 1)}>Try again</Button>
      </div>
    )
  } else if (!focus || !focusName) {
    body = (
      <div className="grid justify-items-center gap-3 py-16 text-center">
        <p className="max-w-md text-style-body text-pretty text-study-text">This person or place is not in the books on this device.</p>
        <Button tone="secondary" onClick={() => onNavigate({ view: 'people' }, { mode: 'push', title: 'People & places' })}>Browse everyone</Button>
      </div>
    )
  } else if (all.length === 0) {
    body = (
      <div className="grid justify-items-center gap-3 py-16 text-center">
        <p className="max-w-md text-style-body text-pretty text-study-text">{`The books link ${focusName} with no one else.`}</p>
        <Button tone="secondary" onClick={() => onNavigate({ view: 'people', entityId }, { mode: 'push', title: focusName })}>Open page</Button>
      </div>
    )
  } else {
    const controls = (
      <div
        className={mergeClassNames(
          'flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2',
          // On a phone the diagram comes first and its settings follow it.
          settings.mode === 'diagram' && 'max-sm:order-last',
        )}
      >
        {phone ? modeSwitch : null}
        {kindFilters.length > 0 ? (
          <FilterChips
            label="Show"
            showLabel
            options={kindFilters.map((value) => ({ value, label: KIND_FILTER_LABELS[value] }))}
            value={kind}
            onChange={(next) => updateSettings({ kind: next })}
          />
        ) : null}
        {anyMentionedOnly ? (
          <Toggle
            checked={includeMentioned}
            onChange={(checked) => updateSettings({ includeMentioned: checked })}
            label="Include people only mentioned together"
            name="people-include-mentioned"
            className="w-auto"
          />
        ) : null}
        <ConnectionsKey />
      </div>
    )

    let view
    if (shown.length === 0) {
      view = mentionedHidden > 0 ? (
        <div className="grid justify-items-center gap-3 rounded-xl bg-study-elevated px-4 py-12 text-center inset-ring inset-ring-study-ink/8">
          <p className="max-w-md text-style-body text-pretty text-study-text">
            {`No source states a relationship for ${focusName}${kind ? ` among ${KIND_FILTER_LABELS[kind].toLowerCase()}` : ''}. ${mentionedHidden.toLocaleString('en-US')} ${mentionedHidden === 1 ? 'name is' : 'names are'} mentioned together with ${focusName}.`}
          </p>
          <Button tone="secondary" onClick={() => updateSettings({ includeMentioned: true })}>Include people only mentioned together</Button>
        </div>
      ) : (
        <div className="grid justify-items-center gap-3 rounded-xl bg-study-elevated px-4 py-12 text-center inset-ring inset-ring-study-ink/8">
          <p className="max-w-md text-style-body text-pretty text-study-text">{`None of ${possessive(focusName)} connections are ${kind ? KIND_FILTER_LABELS[kind].toLowerCase() : 'shown'}.`}</p>
          <Button tone="secondary" onClick={() => updateSettings({ kind: null })}>Show everyone</Button>
        </div>
      )
    } else if (settings.mode === 'diagram') {
      view = <ConnectionsDiagram connections={shown} focus={focus} focusName={focusName} onSelect={select} scope={scope!} selectedId={selectedId} />
    } else {
      view = (
        <ConnectionsList
          connections={shown}
          focusName={focusName}
          onSelect={select}
          selectedId={selectedId}
          partialNote={partial ? `${focusName} has more connections than fit here; these are ${shown.length.toLocaleString('en-US')} of them.` : null}
        />
      )
    }

    body = (
      <div className="flex min-w-0 flex-col gap-3">
        {controls}
        {line ? (
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <p role="status" className="text-style-body text-pretty text-study-muted tabular-nums">{line.text}</p>
            {line.seeAll ? (
              <button
                type="button"
                onClick={() => updateSettings({ mode: 'list' })}
                className="min-h-6 rounded-sm text-style-body text-study-accent-text underline decoration-study-accent/40 underline-offset-2 hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
              >
                See all
              </button>
            ) : null}
            {line.more ? <p className="text-style-body text-pretty text-study-muted tabular-nums">{`· ${line.more}`}</p> : null}
          </div>
        ) : null}
        {view}
      </div>
    )
  }

  return (
    <ApplicationShell
      header={header}
      inspector={inspector}
      inspectorLabel={selectedName ?? undefined}
      onCloseInspector={closeSelection}
    >
      <div className="mx-auto w-full max-w-6xl min-w-0 px-4 py-4 sm:px-5">{body}</div>
    </ApplicationShell>
  )
}

// The small key: the two kinds of line and the Debated marker. Closed by default so it never
// stands between the reader and the names.
function ConnectionsKey() {
  const [open, setOpen] = useState(false)
  const capitalized = (text: string) => text[0].toUpperCase() + text.slice(1)
  return (
    <div className="grid min-w-0 gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="people-connections-key"
        onClick={() => setOpen((current) => !current)}
        className="min-h-9 justify-self-start rounded-md px-2 text-style-body text-study-text hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
      >
        Key
      </button>
      {open ? (
        <ul id="people-connections-key" role="list" className="flex flex-wrap gap-x-4 gap-y-1.5 text-style-meta text-study-text">
          <li className="flex items-center gap-2">
            <span aria-hidden="true" className="h-0 w-6 shrink-0 border-t-2 border-solid border-study-ink/60" />
            {capitalized(EDGE_CLASS_LABELS['belongs-with'])}
          </li>
          <li className="flex items-center gap-2">
            <span aria-hidden="true" className="h-0 w-6 shrink-0 border-t-2 border-dashed border-study-ink/60" />
            {capitalized(EDGE_CLASS_LABELS['mentioned-together'])}
          </li>
          <li className="flex items-center gap-2">
            <span aria-hidden="true" className="size-3 shrink-0 rounded-full bg-study-debated" />
            Debated
          </li>
        </ul>
      ) : null}
    </div>
  )
}
