import { useLayoutEffect, useRef, type RefObject } from 'react'

import { ApplicationShell } from '../components/layout'
import { useShell } from '../components/layout/shell-context'
import { EntityObjectPanel } from '../components/objects/EntityObjectPanel'
import { useBookLabel, useEntityObject } from '../components/objects/use-entity-object'
import { ConnectionsView } from './people/ConnectionsView'
import { displayName } from './people/connections-model'
import { PeopleHome } from './people/PeopleHome'
import { usePeopleNoteTargets } from './people/people-note-targets'
import { readViewState, writeViewState } from './view-state'
import type { WorkspaceProperties } from './workspace-contract'

const PAGE_SCROLL_KEY = 'people.page.scroll'
// The card arrives after a request; past this the remembered position is given up on.
const SCROLL_RESTORE_LIMIT_MS = 3000

// People & places, driven entirely by its route:
//   #/people                      the home: a filter across every book, the names mentioned
//                                 most, and everyone A to Z (?book= opens it on one book)
//   #/people/<id>                 one person, group, or place: the full object card
//   #/people/<id>/connections     everyone they are linked with, as a diagram or a List
// Back and Forward deliver a new route and the place follows it in place. Opening anything in
// another place goes through the frame (useShell), which records the way back.
export function PeopleWorkspace({ route, onNavigate }: WorkspaceProperties) {
  const shell = useShell()
  if (route.entityId && route.peopleView === 'connections') {
    return <ConnectionsView entityId={route.entityId} route={route} onNavigate={onNavigate} />
  }
  if (route.entityId) return <PersonPage entityId={route.entityId} />
  return (
    <PeopleHome
      onNavigate={onNavigate}
      onShowOnMap={(entity) => shell.showOnMap({ kind: 'entity', entityId: entity.id })}
      requestedBookId={route.book ?? null}
      onRequestApplied={() => onNavigate({ ...route, book: undefined }, { mode: 'replace' })}
    />
  )
}

// One person's, group's, or place's own page: the whole object at reading width, shown as soon
// as a link arrives. Its "See all connections" opens the connections view with this page as
// the way back ("← Abraham").
function PersonPage({ entityId }: { entityId: string }) {
  const shell = useShell()
  // The docked Note's link picker offers the person on the page under "Here".
  const record = useEntityObject(entityId)
  const node = record.status === 'ready' ? record.data.node : null
  const bookLabel = useBookLabel(node?.workId ?? node?.corpusId ?? null)
  usePeopleNoteTargets(node ? [{ id: node.id, name: displayName(node), kind: node.kind, bookLabel, selected: false }] : [])
  const content = useRef<HTMLDivElement>(null)
  usePageScroll(entityId, content)
  return (
    <ApplicationShell inspector={null}>
      <div ref={content}>
        <EntityObjectPanel
          entityId={entityId}
          variant="page"
          onOpenConnections={() => shell.openRoute({ view: 'people', entityId, peopleView: 'connections' })}
        />
      </div>
    </ApplicationShell>
  )
}

// A new page starts at its top; Back to a page lands where the reader was on it. The position
// belongs to the history entry and is written once scrolling settles.
function usePageScroll(entityId: string, content: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const element = content.current
    const scroller = element?.closest('main')
    if (!element || !scroller) return
    const saved = readViewState<number>(PAGE_SCROLL_KEY)
    scroller.scrollTop = 0
    let observer: ResizeObserver | null = null
    let giveUp: number | null = null
    if (typeof saved === 'number' && saved > 0) {
      const restore = () => {
        if (scroller.scrollHeight - scroller.clientHeight < saved) return
        scroller.scrollTop = saved
        observer?.disconnect()
      }
      observer = new ResizeObserver(restore)
      observer.observe(element)
      giveUp = window.setTimeout(() => observer?.disconnect(), SCROLL_RESTORE_LIMIT_MS)
    }
    // The reader scrolling first wins over the remembered position.
    const stopRestoring = () => observer?.disconnect()
    for (const type of ['wheel', 'touchstart', 'keydown'] as const) scroller.addEventListener(type, stopRestoring, { passive: true })
    let pending: number | null = null
    const handleScroll = () => {
      if (pending !== null) window.clearTimeout(pending)
      pending = window.setTimeout(() => {
        pending = null
        writeViewState(PAGE_SCROLL_KEY, scroller.scrollTop)
      }, 200)
    }
    scroller.addEventListener('scroll', handleScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', handleScroll)
      for (const type of ['wheel', 'touchstart', 'keydown'] as const) scroller.removeEventListener(type, stopRestoring)
      // A write still waiting would land on the entry the reader has moved to.
      if (pending !== null) window.clearTimeout(pending)
      if (giveUp !== null) window.clearTimeout(giveUp)
      observer?.disconnect()
    }
  }, [entityId, content])
}
